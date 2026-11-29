"""Deterministic Brand Governance, Audit, Compliance Firewall & Closed-Loop Feedback (`src/design_tools/brand_audit.py`).

Implements the high-signal, honest deterministic governance tools ported and refined for Markedown:
1. **Brand Compliance Firewall (`audit_external_vendor_asset`)** — Checks external/generated assets' colors,
   typography, copy guardrails, and optional foreground/background pairs against `DESIGN.md`,
   `onboarding.avoid`, CIEDE2000 (`delta_e_00`), and WCAG 2.1 contrast rules. Emits a redline report,
   exact token replacement map, and SHA-256 certificate.
2. **Structured Brand Completeness & Audit (`audit_brand_completeness`)** — Scores a `BrandMaster` across
   5 concrete pillars aligned with Ivan's dashboard `Overview` health bar (`core_identity`,
   `color_and_accessibility`, `typography_and_hierarchy`, `voice_and_evidence`, `guardrails_and_spec`)
   and generates Copilot-compatible `stage_edit` patch proposals (`apply_brand_audit_patch`).
3. **Closed-Loop Brand Feedback Signal (`record_brand_feedback_signal`)** — Persists approvals,
   rejections, edits, or explicit rules into `learned_preferences`, recompiles & diffs `DESIGN.md`,
   and synchronizes to Qontext shared memory.
"""

from __future__ import annotations

import hashlib
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src import security as security_mod
from src.context.brand_store import (
    DEFAULT_BRAND_PATH,
    load_brand,
    patch_brand,
    save_brand,
)
from src.context.qontext_client import record_artifact_memory, sync_brand_to_qontext
from src.design_tools.brand_context import build_brand_design_context
from src.design_tools.color_math import delta_e_00
from src.design_tools.consistency_tools import (
    audit_color_accessibility,
    contrast_ratio,
    suggest_accessible_hex,
)
from src.design_tools.design_md import compile_design_md, diff_design_md, lint_design_md
from src.models.brand import BrandMaster, BrandPatchRequest
from src.security import (
    PROJECT_ROOT,
    REPO_ROOT,
    resolve_safe_brand_path,
    validate_safe_slug,
)

GENERIC_COPY_CLICHES: tuple[str, ...] = (
    "world-class synergy",
    "next-gen paradigm",
    "supercharge your synergy",
    "best-in-class solution",
    "revolutionary synergy",
    "disruptive innovation",
)


# ---------------------------------------------------------------------------
# 1. Brand Compliance Firewall (CIEDE2000 + Typography + Voice + WCAG)
# ---------------------------------------------------------------------------


class ComplianceFirewallRequest(BaseModel):
    """Input payload for `POST /api/brand/firewall-audit`."""

    brand_path: str | None = Field(
        default=None, description="Optional path to master_brand.json or onboarding brand-file.json"
    )
    vendor_name: str = Field(default="External Creative Vendor", min_length=1)
    asset_name: str = Field(default="Submitted Brand Asset", min_length=1)
    asset_type: Literal[
        "presentation", "offer", "datasheet", "collateral", "landing_page", "merch", "ad_banner"
    ] = "collateral"
    submitted_colors: list[str] = Field(default_factory=list)
    submitted_fonts: list[str] = Field(default_factory=list)
    submitted_headlines: list[str] = Field(default_factory=list)
    submitted_body_copy: str = ""
    submitted_color_pairs: list[tuple[str, str]] = Field(
        default_factory=list,
        description="Optional `(foreground_hex, background_hex)` pairs to verify against WCAG AA (4.5:1)",
    )
    tolerance_de00: float = Field(default=2.0, ge=0.5, le=10.0)


class FirewallRedlineItem(BaseModel):
    """Single actionable redline defect identified by the Compliance Firewall."""

    gate: Literal["color_ciede2000", "typography_spec", "voice_and_copy", "wcag_contrast"]
    severity: Literal["blocking", "warning"]
    code: str
    found_value: str
    expected_value: str
    delta_e_00: float | None = None
    contrast_ratio: float | None = None
    instruction: str


class ComplianceCertificate(BaseModel):
    """Deterministic SHA-256 verification certificate for an audited asset."""

    certificate_id: str
    status: Literal["APPROVED_FOR_PRODUCTION", "REJECTED_REQUIRES_REDLINES"]
    brand_id: str
    sha256_signature: str
    issued_at: str


class ComplianceFirewallReport(BaseModel):
    """Complete output of `audit_external_vendor_asset`."""

    brand_id: str
    brand_name: str
    vendor_name: str
    asset_name: str
    asset_type: str
    passed: bool
    compliance_score: int = Field(ge=0, le=100)
    blocking_count: int
    warning_count: int
    tolerance_de00: float
    redlines: list[FirewallRedlineItem] = Field(default_factory=list)
    token_replacement_map: dict[str, str] = Field(default_factory=dict)
    vendor_redline_markdown: str
    certificate: ComplianceCertificate


def _normalize_hex_safe(raw: str) -> str | None:
    cleaned = raw.strip().lstrip("#")
    if len(cleaned) == 3 and all(ch in "0123456789abcdefABCDEF" for ch in cleaned):
        cleaned = "".join(ch * 2 for ch in cleaned)
    if len(cleaned) == 6 and all(ch in "0123456789abcdefABCDEF" for ch in cleaned):
        return f"#{cleaned.upper()}"
    return None


def audit_external_vendor_asset(
    brand: BrandMaster,
    request: ComplianceFirewallRequest,
    *,
    brand_path: str | Path | None = None,
) -> ComplianceFirewallReport:
    """Run the 4-Gate deterministic Brand Compliance Firewall against `brand` and its compiled `DESIGN.md`."""
    ctx = build_brand_design_context(brand, brand_path=brand_path)
    c = brand.visuals.colors
    t = brand.visuals.typography

    # Build approved palette map: core semantic slots + all brand-approved extended swatches
    approved_named_hexes: list[tuple[str, str]] = [
        ("color.primary", c.primary.upper()),
        ("color.secondary", c.secondary.upper()),
        ("color.accent", c.accent.upper()),
        ("color.background", c.background.upper()),
        ("color.surface", c.surface.upper()),
        ("color.text_primary", c.text_primary.upper()),
        ("color.text_secondary", c.text_secondary.upper()),
        ("neutral.white", "#FFFFFF"),
    ]
    seen_approved = {hx for _, hx in approved_named_hexes}
    for hx in ctx.allowed_hexes:
        up = hx.upper()
        if up not in seen_approved:
            seen_approved.add(up)
            approved_named_hexes.append(("brand.palette", up))

    avoid_colors = [hx.upper() for hx in ctx.avoid_colors if _normalize_hex_safe(hx)]
    avoid_fonts = {f.strip().lower() for f in ctx.avoid_fonts if f.strip()}

    allowed_fonts: set[str] = {
        t.heading_font.strip().lower(),
        t.body_font.strip().lower(),
        t.mono_font.strip().lower(),
    }
    if t.editorial_font:
        allowed_fonts.add(t.editorial_font.strip().lower())
    if brand.onboarding and brand.onboarding.type_scale:
        for row in brand.onboarding.type_scale:
            if row.font and row.font.strip():
                allowed_fonts.add(row.font.strip().lower())
    # Allow explicit open-source web fallbacks mapped in brand_context if they aren't avoided
    for stack in (ctx.heading_font_stack, ctx.body_font_stack, ctx.editorial_font_stack, ctx.mono_font_stack):
        for fam in stack.split(","):
            clean_fam = fam.strip().strip("'\"").lower()
            if clean_fam and clean_fam not in {"sans-serif", "serif", "monospace", "system-ui"}:
                allowed_fonts.add(clean_fam)
    allowed_fonts -= avoid_fonts

    redlines: list[FirewallRedlineItem] = []
    replacement_map: dict[str, str] = {}

    # Gate 1: CIEDE2000 Color & Onboarding Avoid Gate
    for raw_hex in request.submitted_colors:
        norm = _normalize_hex_safe(raw_hex)
        if not norm:
            redlines.append(
                FirewallRedlineItem(
                    gate="color_ciede2000",
                    severity="warning",
                    code="INVALID_HEX_TOKEN",
                    found_value=raw_hex,
                    expected_value=c.primary.upper(),
                    instruction=f"Color value '{raw_hex}' is not a valid #RRGGBB token; map to {c.primary.upper()}.",
                )
            )
            replacement_map[raw_hex] = c.primary.upper()
            continue

        hit_avoid = next(
            (ac for ac in avoid_colors if norm == ac or delta_e_00(norm, ac) < 3.5),
            None,
        )
        if hit_avoid:
            de_primary = round(delta_e_00(norm, c.primary), 2)
            redlines.append(
                FirewallRedlineItem(
                    gate="color_ciede2000",
                    severity="blocking",
                    code="REJECTED_AVOID_COLOR_USED",
                    found_value=norm,
                    expected_value=c.primary.upper(),
                    delta_e_00=de_primary,
                    instruction=(
                        f"Color {norm} matches onboarding-rejected token {hit_avoid}. "
                        f"Replace with confirmed primary {c.primary.upper()}."
                    ),
                )
            )
            replacement_map[norm] = c.primary.upper()
            continue

        nearest_role, nearest_hex = min(
            approved_named_hexes,
            key=lambda kv: delta_e_00(norm, kv[1]),
        )
        de = round(delta_e_00(norm, nearest_hex), 2)
        if de > request.tolerance_de00:
            redlines.append(
                FirewallRedlineItem(
                    gate="color_ciede2000",
                    severity="blocking",
                    code="COLOR_DRIFT_EXCEEDS_DE00_TOLERANCE",
                    found_value=norm,
                    expected_value=nearest_hex,
                    delta_e_00=de,
                    instruction=(
                        f"Color {norm} drifts from `{nearest_role}` ({nearest_hex}) by "
                        f"ΔE00={de} (limit ≤{request.tolerance_de00})."
                    ),
                )
            )
            replacement_map[norm] = nearest_hex

    # Gate 2: Typography Gate
    safe_primary_font = next(
        (
            cand
            for cand in [
                t.heading_font,
                t.body_font,
                ctx.heading_font_stack.split(",")[0].strip().strip("'\""),
                "Inter",
            ]
            if cand and cand.strip().lower() not in avoid_fonts
        ),
        "Inter",
    )
    for raw_font in request.submitted_fonts:
        fl = raw_font.strip().lower()
        if not fl:
            continue
        if fl in avoid_fonts:
            redlines.append(
                FirewallRedlineItem(
                    gate="typography_spec",
                    severity="blocking",
                    code="REJECTED_AVOID_FONT_USED",
                    found_value=raw_font,
                    expected_value=safe_primary_font,
                    instruction=(
                        f"Font '{raw_font}' is explicitly rejected in onboarding.avoid.fonts. "
                        f"Replace with '{safe_primary_font}'."
                    ),
                )
            )
            replacement_map[raw_font] = safe_primary_font
        elif fl not in allowed_fonts:
            redlines.append(
                FirewallRedlineItem(
                    gate="typography_spec",
                    severity="blocking",
                    code="UNAPPROVED_FONT_FAMILY",
                    found_value=raw_font,
                    expected_value=safe_primary_font,
                    instruction=(
                        f"Font '{raw_font}' is outside {brand.identity.name}'s approved typography system. "
                        f"Use '{safe_primary_font}'."
                    ),
                )
            )
            replacement_map[raw_font] = safe_primary_font

    # Gate 3: Voice & Copy Guardrails Gate
    banned_phrases: list[str] = list(ctx.voice_guardrails.get("banned_phrases", []))
    for cliche in GENERIC_COPY_CLICHES:
        if cliche.lower() not in [p.lower() for p in banned_phrases]:
            banned_phrases.append(cliche)

    full_copy = " ".join([*request.submitted_headlines, request.submitted_body_copy])
    full_copy_lower = full_copy.lower()
    for phrase in banned_phrases:
        p_clean = phrase.strip()
        if p_clean and re.search(rf"\b{re.escape(p_clean.lower())}\b", full_copy_lower):
            redlines.append(
                FirewallRedlineItem(
                    gate="voice_and_copy",
                    severity="blocking",
                    code="BANNED_PHRASE_OR_CLICHE",
                    found_value=p_clean,
                    expected_value="Concrete brand proof point",
                    instruction=(
                        f"Remove off-brand phrase '{p_clean}' and replace with specific, "
                        f"verifiable copy aligned with {', '.join(ctx.voice_guardrails['tone_of_voice'][:3])} tone."
                    ),
                )
            )

    # Gate 4: Optional WCAG Contrast Pair Gate
    for fg_raw, bg_raw in request.submitted_color_pairs:
        fg = _normalize_hex_safe(fg_raw)
        bg = _normalize_hex_safe(bg_raw)
        if not fg or not bg:
            continue
        ratio = contrast_ratio(fg, bg)
        if ratio < 4.5:
            suggested = suggest_accessible_hex(fg, bg, target_ratio=4.5)
            instr = (
                f"Pair {fg} on {bg} achieves {ratio}:1 (below WCAG AA 4.5:1). "
                + (
                    f"Adjust foreground to {suggested}."
                    if suggested.upper() != fg.upper()
                    else "Reserve for large bold display text (≥18pt / AA-Large) or darken the background surface."
                )
            )
            redlines.append(
                FirewallRedlineItem(
                    gate="wcag_contrast",
                    severity="blocking" if ratio < 3.0 else "warning",
                    code="WCAG_AA_CONTRAST_FAILURE",
                    found_value=f"{fg} on {bg}",
                    expected_value=f"{suggested} on {bg}",
                    contrast_ratio=ratio,
                    instruction=instr,
                )
            )
            if suggested.upper() != fg.upper():
                replacement_map[fg] = suggested

    blocking_count = sum(1 for r in redlines if r.severity == "blocking")
    warning_count = sum(1 for r in redlines if r.severity == "warning")
    passed = blocking_count == 0
    score = max(0, 100 - blocking_count * 18 - warning_count * 6)

    issued_at = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    sig_payload = (
        f"{brand.brand_id}:{request.vendor_name}:{request.asset_name}:"
        f"{passed}:{score}:{','.join(sorted(replacement_map.keys()))}"
    )
    sha_sig = hashlib.sha256(sig_payload.encode("utf-8")).hexdigest()
    status: Literal["APPROVED_FOR_PRODUCTION", "REJECTED_REQUIRES_REDLINES"] = (
        "APPROVED_FOR_PRODUCTION" if passed else "REJECTED_REQUIRES_REDLINES"
    )

    md_lines = [
        f"# Brand Compliance Firewall Report — {request.asset_name}",
        f"- **Brand:** {brand.identity.name} (`{brand.brand_id}`)",
        f"- **Vendor:** {request.vendor_name}",
        f"- **Verdict:** `{status}` (Score: {score}/100 · {blocking_count} blocking, {warning_count} warnings)",
    ]
    if redlines:
        md_lines.append("")
        md_lines.append("## Redline Items")
        for item in redlines:
            md_lines.append(
                f"- **[{item.severity.upper()} · {item.code}]** `{item.found_value}` → `{item.expected_value}`: {item.instruction}"
            )
    else:
        md_lines.append("")
        md_lines.append("All submitted colors, fonts, copy guardrails, and contrast checks passed.")

    return ComplianceFirewallReport(
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        vendor_name=request.vendor_name,
        asset_name=request.asset_name,
        asset_type=request.asset_type,
        passed=passed,
        compliance_score=score,
        blocking_count=blocking_count,
        warning_count=warning_count,
        tolerance_de00=request.tolerance_de00,
        redlines=redlines,
        token_replacement_map=replacement_map,
        vendor_redline_markdown="\n".join(md_lines),
        certificate=ComplianceCertificate(
            certificate_id=f"cert-{sha_sig[:10]}",
            status=status,
            brand_id=brand.brand_id,
            sha256_signature=sha_sig,
            issued_at=issued_at,
        ),
    )


# ---------------------------------------------------------------------------
# 2. Structured Brand Completeness & Audit + Copilot-Ready Patch Proposals
# ---------------------------------------------------------------------------


class AuditPillarScore(BaseModel):
    """Score and diagnostics for one brand readiness pillar."""

    pillar_id: Literal[
        "core_identity",
        "color_and_accessibility",
        "typography_and_hierarchy",
        "voice_and_evidence",
        "guardrails_and_spec",
    ]
    label: str
    score: int = Field(ge=0, le=100)
    weight: float
    status: Literal["strong", "needs_attention", "critical"]
    findings: list[str] = Field(default_factory=list)


class CopilotStageEditAction(BaseModel):
    """Exact client-action shape expected by Ivan's `platform/src/lib/copilot.ts` (`ClientAction`)."""

    type: Literal["stage_edit"] = "stage_edit"
    path: str
    label: str
    from_value: str = Field(alias="from")
    to: Any

    model_config = {"populate_by_name": True}


class BrandAuditPatchProposal(BaseModel):
    """Actionable 1-click patch proposal targeting a specific `BrandMaster` defect."""

    patch_id: str
    severity: Literal["critical", "recommended"]
    path: str
    label: str
    from_value: Any
    to_value: Any
    rationale: str
    copilot_action: CopilotStageEditAction
    brand_patch: dict[str, Any]


class BrandAuditReport(BaseModel):
    """Structured deterministic brand completeness, WCAG, DESIGN.md, and patch audit report."""

    brand_id: str
    brand_name: str
    overall_score: int = Field(ge=0, le=100)
    maturity_tier: Literal["seed", "calibrated", "production"]
    wcag_score: int = Field(ge=0, le=100)
    design_md_lint_score: int = Field(ge=0, le=100)
    missing_fields: list[str] = Field(default_factory=list)
    open_onboarding_questions: int = 0
    pillars: list[AuditPillarScore]
    proposed_patches: list[BrandAuditPatchProposal] = Field(default_factory=list)
    summary: str


def _pillar_status(score: int) -> Literal["strong", "needs_attention", "critical"]:
    if score >= 80:
        return "strong"
    if score >= 55:
        return "needs_attention"
    return "critical"


def audit_brand_completeness(brand: BrandMaster) -> BrandAuditReport:
    """Compute a deterministic 5-pillar completeness, WCAG, and DESIGN.md audit with Copilot patch proposals."""
    ob = brand.onboarding
    fs = ob.field_status if ob else {}
    avoid_colors = {hx.upper() for hx in (ob.avoid.colors if ob else [])}
    avoid_fonts = {f.lower() for f in (ob.avoid.fonts if ob else [])}

    wcag = audit_color_accessibility(brand)
    design_md = compile_design_md(brand)
    md_lint = lint_design_md(design_md, brand)

    missing_fields: list[str] = [k for k, v in fs.items() if v == "not_found"]
    patches: list[BrandAuditPatchProposal] = []

    # Pillar 1: Core Identity (25%)
    id_score = 100
    id_findings: list[str] = []
    if not brand.identity.tagline or fs.get("identity.tagline") == "not_found":
        id_score -= 20
        id_findings.append("Tagline is missing or derived without direct confirmation.")
        if "identity.tagline" not in missing_fields and not brand.identity.tagline:
            missing_fields.append("identity.tagline")
    if not brand.identity.mission or fs.get("identity.mission") == "not_found":
        id_score -= 20
        id_findings.append("Mission statement has no confirmed source evidence.")
        if "identity.mission" not in missing_fields and not brand.identity.mission:
            missing_fields.append("identity.mission")
    if not brand.identity.target_audience or fs.get("identity.target_audience") == "not_found":
        id_score -= 20
        id_findings.append("Target audience / ICP is not explicitly defined.")
        if "identity.target_audience" not in missing_fields and not brand.identity.target_audience:
            missing_fields.append("identity.target_audience")
    if len(brand.identity.keywords) < 2:
        id_score -= 15
        id_findings.append("Fewer than 2 positioning keywords defined.")
    if not id_findings:
        id_findings.append("Name, tagline, mission, audience, and keywords are populated.")
    id_score = max(20, id_score)

    # Pillar 2: Color & WCAG Accessibility (25%)
    c = brand.visuals.colors
    color_findings: list[str] = []
    color_score = wcag.accessibility_score
    for slot_name, hx in (
        ("primary", c.primary),
        ("secondary", c.secondary),
        ("accent", c.accent),
        ("text_primary", c.text_primary),
        ("text_secondary", c.text_secondary),
    ):
        if hx.upper() in avoid_colors:
            color_score -= 20
            color_findings.append(f"`visuals.colors.{slot_name}` ({hx}) collides with onboarding.avoid.colors.")

    for pair in wcag.pairs:
        if not pair.wcag_aa_normal and pair.suggested_foreground_hex:
            suggested = pair.suggested_foreground_hex.upper()
            if suggested in avoid_colors:
                continue
            color_findings.append(
                f"{pair.pair_name} contrast is {pair.contrast_ratio}:1 (below WCAG AA 4.5:1); suggest {suggested}."
            )
            # Only propose automatic color patches for foreground semantic slots (not pure white text)
            if pair.foreground_token in {"primary", "secondary", "accent", "text_primary", "text_secondary"}:
                path = f"visuals.colors.{pair.foreground_token}"
                label = f"Improve {pair.foreground_token.replace('_', ' ')} contrast"
                patches.append(
                    BrandAuditPatchProposal(
                        patch_id=f"wcag-{pair.foreground_token}",
                        severity="critical" if pair.contrast_ratio < 3.0 else "recommended",
                        path=path,
                        label=label,
                        from_value=pair.foreground_hex,
                        to_value=suggested,
                        rationale=(
                            f"{pair.pair_name} currently measures {pair.contrast_ratio}:1 against "
                            f"{pair.background_hex}; adjusting to {suggested} reaches WCAG AA (≥4.5:1) while preserving brand hue."
                        ),
                        copilot_action=CopilotStageEditAction(
                            path=path,
                            label=label,
                            **{"from": pair.foreground_hex},
                            to=suggested,
                        ),
                        brand_patch={"visuals": {"colors": {pair.foreground_token: suggested}}},
                    )
                )
    if not color_findings:
        color_findings.append(f"All audited semantic color pairs pass WCAG checks (score {wcag.accessibility_score}/100).")
    color_score = max(20, min(100, color_score))

    # Pillar 3: Typography & Hierarchy (15%)
    t = brand.visuals.typography
    typo_score = 100
    typo_findings: list[str] = []
    for role, fname in (("heading_font", t.heading_font), ("body_font", t.body_font), ("mono_font", t.mono_font)):
        if fname.lower() in avoid_fonts:
            typo_score -= 30
            typo_findings.append(f"`visuals.typography.{role}` ('{fname}') is in onboarding.avoid.fonts.")
            replacement = t.body_font if role == "heading_font" and t.body_font.lower() not in avoid_fonts else "Inter"
            patches.append(
                BrandAuditPatchProposal(
                    patch_id=f"avoid-font-{role}",
                    severity="critical",
                    path=f"visuals.typography.{role}",
                    label=f"Replace rejected {role.replace('_', ' ')}",
                    from_value=fname,
                    to_value=replacement,
                    rationale=f"'{fname}' was rejected during onboarding; switch to '{replacement}'.",
                    copilot_action=CopilotStageEditAction(
                        path=f"visuals.typography.{role}",
                        label=f"Replace rejected {role.replace('_', ' ')}",
                        **{"from": fname},
                        to=replacement,
                    ),
                    brand_patch={"visuals": {"typography": {role: replacement}}},
                )
            )
    if fs.get("visuals.typography.scale.h2") == "not_found":
        typo_score -= 10
        typo_findings.append("H2 scale token was not explicitly measured in onboarding sources.")
    if fs.get("visuals.typography.mono_font") == "not_found":
        typo_score -= 5
        typo_findings.append("Monospace font fell back to default.")
    if not typo_findings:
        typo_findings.append(
            f"Heading ('{t.heading_font}'), body ('{t.body_font}'), and scale ({t.scale.h1}/{t.scale.body}) are verified."
        )
    typo_score = max(20, typo_score)

    # Pillar 4: Voice & Evidence (15%)
    voice_score = 100
    voice_findings: list[str] = []
    if len(brand.identity.tone_of_voice) < 2:
        voice_score -= 25
        voice_findings.append("Fewer than 2 tone-of-voice descriptors defined.")
        suggested_tone = ["clear", "credible", "direct"]
        patches.append(
            BrandAuditPatchProposal(
                patch_id="voice-baseline-tone",
                severity="recommended",
                path="identity.tone_of_voice",
                label="Set baseline tone of voice",
                from_value=brand.identity.tone_of_voice,
                to_value=suggested_tone,
                rationale="Adding 3 explicit tone descriptors improves consistency across decks and documents.",
                copilot_action=CopilotStageEditAction(
                    path="identity.tone_of_voice",
                    label="Set baseline tone of voice",
                    **{"from": ", ".join(brand.identity.tone_of_voice) or "(empty)"},
                    to=suggested_tone,
                ),
                brand_patch={"identity": {"tone_of_voice": suggested_tone}},
            )
        )
    if not brand.identity.messaging_pillars and not brand.identity.personas:
        voice_score -= 20
        voice_findings.append("No structured messaging_pillars or buyer personas recorded yet.")
    total_rules = (
        len(brand.learned_preferences.presentation_rules)
        + len(brand.learned_preferences.visual_edit_rules)
        + len(brand.learned_preferences.document_rules)
        + len(brand.learned_preferences.copywriting_rules)
    )
    if total_rules == 0:
        voice_score -= 15
        voice_findings.append("No learned brand rules accumulated yet.")
    if not voice_findings:
        voice_findings.append(
            f"Tone ({', '.join(brand.identity.tone_of_voice[:3])}) and {total_rules} learned rules active."
        )
    voice_score = max(20, voice_score)

    # Pillar 5: Guardrails, Assets & DESIGN.md Spec (20%)
    guard_score = md_lint.score
    guard_findings: list[str] = []
    open_q = ob.open_questions if ob else 0
    if open_q > 0:
        guard_score -= min(20, open_q * 5)
        guard_findings.append(f"{open_q} unresolved onboarding A/B question(s) remain.")
    if not (brand.visuals.assets.logo_light or brand.visuals.assets.logo_dark):
        guard_score -= 15
        guard_findings.append("No brand logo asset (`logo_light` or `logo_dark`) is linked yet.")
    for issue in md_lint.issues:
        if issue.severity == "error":
            guard_findings.append(f"DESIGN.md lint [{issue.code}]: {issue.message}")
    if not guard_findings:
        guard_findings.append(f"DESIGN.md spec passed linting ({md_lint.score}/100) with brand marks linked.")
    guard_score = max(20, min(100, guard_score))

    pillars = [
        AuditPillarScore(
            pillar_id="core_identity",
            label="Core Identity & Positioning",
            score=id_score,
            weight=0.25,
            status=_pillar_status(id_score),
            findings=id_findings,
        ),
        AuditPillarScore(
            pillar_id="color_and_accessibility",
            label="Color Palette & WCAG Contrast",
            score=color_score,
            weight=0.25,
            status=_pillar_status(color_score),
            findings=color_findings,
        ),
        AuditPillarScore(
            pillar_id="typography_and_hierarchy",
            label="Typography & Scale Hierarchy",
            score=typo_score,
            weight=0.15,
            status=_pillar_status(typo_score),
            findings=typo_findings,
        ),
        AuditPillarScore(
            pillar_id="voice_and_evidence",
            label="Voice, Evidence & Rules",
            score=voice_score,
            weight=0.15,
            status=_pillar_status(voice_score),
            findings=voice_findings,
        ),
        AuditPillarScore(
            pillar_id="guardrails_and_spec",
            label="DESIGN.md Spec & Brand Marks",
            score=guard_score,
            weight=0.20,
            status=_pillar_status(guard_score),
            findings=guard_findings,
        ),
    ]

    overall = round(sum(p.score * p.weight for p in pillars))
    maturity: Literal["seed", "calibrated", "production"] = (
        "production" if overall >= 85 else "calibrated" if overall >= 65 else "seed"
    )

    return BrandAuditReport(
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        overall_score=overall,
        maturity_tier=maturity,
        wcag_score=wcag.accessibility_score,
        design_md_lint_score=md_lint.score,
        missing_fields=sorted(set(missing_fields)),
        open_onboarding_questions=open_q,
        pillars=pillars,
        proposed_patches=patches,
        summary=(
            f"{brand.identity.name} scored {overall}/100 ({maturity} tier) — "
            f"WCAG {wcag.accessibility_score}/100, DESIGN.md lint {md_lint.score}/100, "
            f"{len(patches)} actionable patch proposal(s)."
        ),
    )


class ApplyAuditPatchRequest(BaseModel):
    """Input payload for `POST /api/brand/audit/apply-patch`."""

    brand_path: str | None = None
    brand_patch: dict[str, Any] = Field(
        ..., description="Partial BrandMaster update payload (from `BrandAuditPatchProposal.brand_patch`)"
    )
    patch_id: str | None = None
    sync_qontext: bool = True


def _resolve_safe_brand_write_target(
    brand: BrandMaster,
    requested_path: str | Path | None,
) -> tuple[Path | None, bool]:
    """Never overwrite files inside Sebastian's `onboarding/` directory; redirect to learned overrides."""
    onboarding_root = (Path(__file__).resolve().parents[3] / "onboarding").resolve()
    resolved_target = (
        resolve_safe_brand_path(requested_path, allow_missing=True)
        if requested_path
        else DEFAULT_BRAND_PATH.resolve()
    )
    if resolved_target.is_relative_to(onboarding_root):
        safe_bid = validate_safe_slug(brand.brand_id, "brand_id")
        override_path = security_mod.DEFAULT_OUTPUT_DIR / "learned_overrides" / f"{safe_bid}.json"
        return override_path, True
    return (Path(requested_path) if requested_path else None), False


def _to_public_brand_path(path: Path) -> str:
    """Format a persisted brand path as repo-relative (or basename for temp paths) to avoid OS path leaks."""
    resolved = path.resolve()
    for root in (REPO_ROOT.resolve(), PROJECT_ROOT.resolve()):
        if resolved.is_relative_to(root):
            return resolved.relative_to(root).as_posix()
    return resolved.name


def apply_brand_audit_patch(request: ApplyAuditPatchRequest) -> dict[str, Any]:
    """Apply an audit patch to `master_brand.json`, diff `DESIGN.md`, and sync Qontext memory."""
    before = load_brand(request.brand_path)
    before_md = compile_design_md(before)

    write_target, redirected = _resolve_safe_brand_write_target(before, request.brand_path)
    if redirected and write_target is not None:
        if not write_target.is_file():
            save_brand(before, path=write_target)
        updated = patch_brand(BrandPatchRequest.model_validate(request.brand_patch), path=write_target)
    else:
        updated = patch_brand(BrandPatchRequest.model_validate(request.brand_patch), path=request.brand_path)
    after_md = compile_design_md(updated)
    md_diff = diff_design_md(before_md, after_md)
    post_audit = audit_brand_completeness(updated)

    qontext_receipt: dict[str, Any] | None = None
    if request.sync_qontext:
        qontext_receipt = sync_brand_to_qontext(updated)
        record_artifact_memory(
            brand_id=updated.brand_id,
            artifact_type="brand_audit_patch",
            summary=f"Applied audit patch '{request.patch_id or 'custom'}' (new score: {post_audit.overall_score}/100).",
        )

    return {
        "status": "applied",
        "patch_id": request.patch_id,
        "brand_id": updated.brand_id,
        "updated_at": updated.updated_at,
        "design_md_diff": md_diff.model_dump(mode="json"),
        "post_audit": post_audit.model_dump(mode="json"),
        "qontext": qontext_receipt,
    }


# ---------------------------------------------------------------------------
# 3. Closed-Loop Brand Feedback Signal -> learned_preferences + DESIGN.md + Qontext
# ---------------------------------------------------------------------------


class BrandFeedbackSignalRequest(BaseModel):
    """Input payload for `POST /api/brand/feedback-signal`."""

    brand_path: str | None = None
    artifact_id: str = Field(..., min_length=1)
    artifact_type: Literal[
        "presentation", "document", "collateral", "landing_page", "merch", "visual"
    ] = "presentation"
    signal_type: Literal["approve", "reject", "edit", "rule_addition"] = "edit"
    category: Literal["presentation", "visual", "document", "copywriting"] = "presentation"
    rule_text: str | None = Field(
        default=None,
        description="Explicit brand rule to persist into `learned_preferences` (optional for pure approvals)",
    )
    context_note: str = Field(
        default="",
        description="Free-form user feedback or description of what was approved, rejected, or edited",
    )
    persist_to_brand: bool = Field(
        default=True,
        description="When True, writes new learned rule into `master_brand.json` on disk",
    )


def record_brand_feedback_signal(request: BrandFeedbackSignalRequest) -> dict[str, Any]:
    """Ingest user feedback from Ivan's dashboard, evolve `learned_preferences` + `DESIGN.md`, and sync Qontext."""
    brand = load_brand(request.brand_path)
    before_md = compile_design_md(brand)

    derived_rule = (request.rule_text or "").strip()
    if not derived_rule and request.signal_type in {"reject", "edit", "rule_addition"} and request.context_note.strip():
        prefix = "Avoid" if request.signal_type == "reject" else "Prefer"
        derived_rule = f"{prefix} ({request.artifact_type}): {request.context_note.strip()}"

    category_attr = {
        "presentation": "presentation_rules",
        "visual": "visual_edit_rules",
        "document": "document_rules",
        "copywriting": "copywriting_rules",
    }[request.category]

    rule_added = False
    if derived_rule:
        rules_bucket: list[str] = getattr(brand.learned_preferences, category_attr)
        if derived_rule not in rules_bucket:
            rules_bucket.append(derived_rule)
            rule_added = True

    persisted_path: str | None = None
    if request.persist_to_brand and rule_added:
        write_target, _ = _resolve_safe_brand_write_target(brand, request.brand_path)
        saved = save_brand(brand, path=write_target)
        persisted_path = _to_public_brand_path(saved)

    after_md = compile_design_md(brand)
    md_diff = diff_design_md(before_md, after_md)

    qontext_sync = sync_brand_to_qontext(brand)
    artifact_log = record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type=f"feedback_{request.signal_type}",
        summary=(
            f"[{request.signal_type.upper()}] {request.artifact_type} `{request.artifact_id}`"
            + (f" — {request.context_note}" if request.context_note else "")
        ),
        new_rules=[derived_rule] if derived_rule else None,
    )

    return {
        "status": "recorded",
        "brand_id": brand.brand_id,
        "artifact_id": request.artifact_id,
        "signal_type": request.signal_type,
        "category": request.category,
        "rule_added": rule_added,
        "learned_rule": derived_rule or None,
        "persisted_to_brand": bool(persisted_path),
        "persisted_path": persisted_path,
        "learned_preferences": brand.learned_preferences.model_dump(mode="json"),
        "design_md_diff": md_diff.model_dump(mode="json"),
        "qontext_sync": qontext_sync,
        "artifact_memory": artifact_log,
    }
