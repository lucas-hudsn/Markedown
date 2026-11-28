"""Sebastian DTCG Design Token Compiler & Executable `check_spec` Rule Engine (`src/design_tools/sebastian_tokens.py`).

Directly bridges Sebastian's `onboarding` work (`markedown.onboarding/v0.1` profile + `master_brand.json`)
into the Markedown generation and linting pipeline:
1. Parses or synthesizes Sebastian's DTCG tokens (`color.primary`, `color.accent`, `color.text`,
   `color.background`, `font.heading`, `font.body`, plus OKLCH-derived `color.secondary`, `color.surface`,
   `color.border`, `scale.h1`, `scale.h2`, `scale.body`) with full candidate `score_breakdown`,
   `evidence` IDs, `declared` flags, and `confidence`.
2. Evaluates Sebastian's exact `check_spec` rules (`color_equals` with `tolerance_de00: 2` and `banned`
   hex list; `font_family` with `expected` and `banned` typefaces) using CIEDE2000 (`delta_e_00`).
3. Exports a comprehensive W3C Design Tokens (`design-tokens.w3c.json`) + CSS token bundle so
   every presentation, business document, and visual asset uses deterministic tokens rather than AI coding.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.design_tools.color_math import (
    delta_e_00,
    derive_oklch_companion_tokens,
    hex_to_lab,
    hex_to_oklch,
    is_neutral,
    wcag_contrast,
)
from src.models.brand import BrandMaster

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ONBOARDING_PROFILE_PATH = (
    PROJECT_ROOT / "onboarding" / "data" / "examples" / "example-output.json"
)
HEX_PATTERN = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")


class SebastianCandidate(BaseModel):
    """Candidate value in a token's `score_breakdown` (from `onboarding/src/lib/types.ts`)."""

    value: str
    share: float = 1.0
    score: float = 0.05
    declared: bool = False
    sources: list[str] = Field(default_factory=list)
    evidence: list[str] = Field(default_factory=list)
    variants: list[str] = Field(default_factory=list)
    sample: str | None = None
    detail: str | None = None


class SebastianToken(BaseModel):
    """DTCG-style token from Sebastian's onboarding pipeline (`color.primary`, `font.heading`, etc.)."""

    path: str
    type: Literal["color", "fontFamily", "dimension", "string"] = Field(
        default="color", alias="$type"
    )
    value: str
    name: str | None = None
    role: str
    context: str = "screen-light"
    status: Literal[
        "confirmed", "derived", "measured", "flexible", "conflict", "question", "accident"
    ] = "derived"
    confidence: float = 1.0
    declared: bool = True
    score_breakdown: list[SebastianCandidate] = Field(default_factory=list)
    evidence: list[str] = Field(default_factory=list)
    confirmed_by: str | None = None
    confirmed_at: str | None = None
    oklch: dict[str, float] | None = None
    lab: list[float] | None = None

    model_config = {"populate_by_name": True, "extra": "allow"}


class SebastianRule(BaseModel):
    """Confirmed or candidate brand rule with machine-executable `check_spec`."""

    id: str
    statement: str
    rationale: str = ""
    scope: dict[str, list[str]] = Field(
        default_factory=lambda: {"doc_types": ["*"], "medium": ["*"]}
    )
    severity: Literal["blocking", "warning", "advisory"] = "blocking"
    check_kind: Literal["exact", "judge", "human_first"] = "exact"
    check_spec: dict[str, Any] = Field(default_factory=dict)
    status: Literal["candidate", "confirmed", "flexible"] = "confirmed"
    prior: float = 0.5
    posterior: float = 0.8
    source: str = "onboarding"
    version: int = 1
    confirmed_by: str | None = None
    confirmed_at: str | None = None


class SebastianExemplar(BaseModel):
    """Good or bad exemplar pair linked to an onboarding A/B question and rule."""

    polarity: Literal["good", "bad"]
    rule_ids: list[str] = Field(default_factory=list)
    content: str
    why: str
    source: str = "onboarding_pair"
    answer_meta: dict[str, str] = Field(default_factory=dict)


class RuleCheckFinding(BaseModel):
    """Single deterministic finding produced when running Sebastian's `check_spec` rules."""

    rule_id: str
    token_path: str
    check_type: str
    passed: bool
    severity: Literal["blocking", "warning", "advisory"] = "blocking"
    expected: str
    actual: str | None = None
    delta_e_00: float | None = None
    banned_matches: list[str] = Field(default_factory=list)
    message: str


class RuleEvaluationReport(BaseModel):
    """Report produced by `evaluate_sebastian_rules` across tokens and artifacts."""

    brand_id: str
    passed: bool
    total_rules_checked: int
    blocking_failures: int
    findings: list[RuleCheckFinding] = Field(default_factory=list)


class CompiledDesignTokenBundle(BaseModel):
    """Complete compiled design token system combining Sebastian's DTCG tokens, OKLCH derivations & rules."""

    schema_version: str = "markedown.tokens/v1.0"
    onboarding_schema: str = "markedown.onboarding/v0.1"
    brand_id: str
    brand_name: str
    tokens: list[SebastianToken]
    tokens_by_path: dict[str, dict[str, Any]]
    oklch_Derived: dict[str, Any]
    rules: list[SebastianRule]
    exemplars: list[SebastianExemplar]
    accident_tokens_isolated: list[str] = Field(default_factory=list)
    css_variables: dict[str, str]
    w3c_dtcg: dict[str, Any]
    rule_evaluation: RuleEvaluationReport


def _enrich_color_token_math(token: SebastianToken) -> SebastianToken:
    if token.type == "color" and token.value.startswith("#"):
        try:
            token.oklch = hex_to_oklch(token.value)
            token.lab = [round(v, 3) for v in hex_to_lab(token.value)]
        except Exception:
            pass
    return token


def load_or_synthesize_sebastian_profile(
    brand: BrandMaster,
    onboarding_profile: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Load Sebastian's `example-output.json` profile if matching, or synthesize a full `markedown.onboarding/v0.1` profile from `BrandMaster`."""
    if onboarding_profile is None and DEFAULT_ONBOARDING_PROFILE_PATH.exists():
        try:
            raw = json.loads(DEFAULT_ONBOARDING_PROFILE_PATH.read_text(encoding="utf-8"))
            if raw.get("brand", {}).get("slug") == brand.brand_id:
                onboarding_profile = raw
        except Exception:
            onboarding_profile = None

    c = brand.visuals.colors
    t = brand.visuals.typography
    ob = brand.onboarding
    fs = ob.field_status if ob else {}
    avoid_colors = list(ob.avoid.colors) if ob else []
    avoid_fonts = list(ob.avoid.fonts) if ob else []

    if onboarding_profile and isinstance(onboarding_profile.get("tokens"), list):
        # Sync any updated token values from `brand` (e.g. if Ivan patched accent color on the dashboard)
        cloned = json.loads(json.dumps(onboarding_profile))
        path_to_brand_val = {
            "color.primary": c.primary,
            "color.accent": c.accent,
            "color.text": c.text_primary,
            "color.background": c.background,
            "font.heading": t.heading_font,
            "font.body": t.body_font,
        }
        for tok in cloned.get("tokens", []):
            p = tok.get("path")
            if p in path_to_brand_val and path_to_brand_val[p]:
                tok["value"] = path_to_brand_val[p]
        for rule in cloned.get("rules", []):
            spec = rule.get("check_spec", {})
            tok_path = spec.get("token")
            if tok_path in path_to_brand_val and path_to_brand_val[tok_path]:
                spec["expected"] = path_to_brand_val[tok_path]
        return cloned

    # Synthesize a complete `markedown.onboarding/v0.1` structure from `BrandMaster`
    def _status(field_key: str) -> str:
        raw_st = fs.get(field_key, "confirmed")
        return "confirmed" if raw_st == "confirmed" else "derived"

    tokens_raw: list[dict[str, Any]] = [
        {
            "path": "color.primary",
            "$type": "color",
            "value": c.primary,
            "name": "Signal Blue" if c.primary == "#0050D8" else "Primary Brand",
            "role": "primary",
            "context": "screen-light",
            "status": _status("visuals.colors.primary"),
            "confidence": 0.9,
            "declared": True,
            "score_breakdown": [{"value": c.primary, "share": 1.0, "score": 0.05, "declared": True}],
            "evidence": ["ev_primary"],
        },
        {
            "path": "color.accent",
            "$type": "color",
            "value": c.accent,
            "name": "Amber" if c.accent == "#FFB000" else "Accent Highlight",
            "role": "accent",
            "context": "screen-light",
            "status": _status("visuals.colors.accent"),
            "confidence": 1.0,
            "declared": True,
            "score_breakdown": [{"value": c.accent, "share": 1.0, "score": 0.03, "declared": True}],
            "evidence": ["ev_accent"],
        },
        {
            "path": "color.text",
            "$type": "color",
            "value": c.text_primary,
            "name": "Graphite" if c.text_primary == "#1F2933" else "Primary Ink",
            "role": "text",
            "context": "screen-light",
            "status": _status("visuals.colors.text_primary"),
            "confidence": 0.85,
            "declared": True,
            "score_breakdown": [
                {"value": c.text_primary, "share": 0.84, "score": 0.05, "declared": True},
                {"value": c.text_secondary, "share": 0.16, "score": 0.01, "declared": False},
            ],
            "evidence": ["ev_text"],
        },
        {
            "path": "color.background",
            "$type": "color",
            "value": c.background,
            "name": "Paper",
            "role": "background",
            "context": "screen-light",
            "status": "derived",
            "confidence": 1.0,
            "declared": True,
            "score_breakdown": [{"value": c.background, "share": 1.0, "score": 0.01, "declared": True}],
            "evidence": ["ev_bg"],
        },
        {
            "path": "font.heading",
            "$type": "fontFamily",
            "value": t.heading_font,
            "role": "heading",
            "context": "screen-light",
            "status": _status("visuals.typography.heading_font"),
            "confidence": 0.88,
            "declared": True,
            "score_breakdown": [{"value": t.heading_font, "share": 0.88, "score": 0.02, "declared": True}],
            "evidence": ["ev_font_heading"],
        },
        {
            "path": "font.body",
            "$type": "fontFamily",
            "value": t.body_font,
            "role": "body",
            "context": "screen-light",
            "status": _status("visuals.typography.body_font"),
            "confidence": 0.90,
            "declared": True,
            "score_breakdown": [{"value": t.body_font, "share": 0.90, "score": 0.08, "declared": True}],
            "evidence": ["ev_font_body"],
        },
    ]

    rules_raw: list[dict[str, Any]] = [
        {
            "id": "color-primary-value",
            "statement": (
                f"Use {c.primary} for the primary colour"
                + (f"; avoid {', '.join(avoid_colors)}." if avoid_colors else ".")
            ),
            "rationale": "Confirmed primary brand colour token.",
            "scope": {"doc_types": ["*"], "medium": ["*"]},
            "severity": "blocking",
            "check_kind": "exact",
            "check_spec": {
                "type": "color_equals",
                "token": "color.primary",
                "expected": c.primary,
                "banned": avoid_colors,
                "tolerance_de00": 2,
            },
            "status": "confirmed",
            "prior": 0.5,
            "posterior": 0.8,
            "source": "onboarding",
            "version": 1,
        },
        {
            "id": "font-heading-value",
            "statement": (
                f"Set headings in {t.heading_font}"
                + (f"; avoid {', '.join(avoid_fonts)}." if avoid_fonts else ".")
            ),
            "rationale": "Confirmed heading typeface token.",
            "scope": {"doc_types": ["*"], "medium": ["*"]},
            "severity": "blocking",
            "check_kind": "exact",
            "check_spec": {
                "type": "font_family",
                "token": "font.heading",
                "expected": t.heading_font,
                "banned": avoid_fonts,
            },
            "status": "confirmed",
            "prior": 0.5,
            "posterior": 0.8,
            "source": "onboarding",
            "version": 2,
        },
    ]

    return {
        "schema": "markedown.onboarding/v0.1",
        "tokens": tokens_raw,
        "rules": rules_raw,
        "exemplars": [],
        "evidence": [],
    }


def evaluate_sebastian_rules(
    brand: BrandMaster,
    tokens_by_path: dict[str, dict[str, Any]],
    rules: list[SebastianRule],
    candidate_colors: list[str] | None = None,
    candidate_fonts: list[str] | None = None,
    accident_colors: list[str] | None = None,
) -> RuleEvaluationReport:
    """Deterministically execute Sebastian's `check_spec` rules using CIEDE2000 (`delta_e_00`) and exact font matching."""
    findings: list[RuleCheckFinding] = []
    extra_colors = [c.upper() for c in (candidate_colors or []) if c and c.startswith("#")]
    extra_fonts = [f.strip() for f in (candidate_fonts or []) if f and f.strip()]
    accidents = [c.upper() for c in (accident_colors or ["#0000EE"]) if c]

    for rule in rules:
        spec = rule.check_spec
        check_type = str(spec.get("type", ""))
        token_path = str(spec.get("token", ""))
        expected = str(spec.get("expected", ""))
        banned_list = [str(b) for b in spec.get("banned", []) if b]
        tolerance = float(spec.get("tolerance_de00", 2.0))

        tok_entry = tokens_by_path.get(token_path, {})
        actual_val = str(tok_entry.get("value", ""))

        if check_type == "color_equals":
            de_actual = delta_e_00(actual_val, expected) if (actual_val and expected) else 999.0
            banned_hits: list[str] = []

            # Check active token and any candidate artifact colors against banned + accident colors
            for test_hex in [actual_val, *extra_colors]:
                if not test_hex or not test_hex.startswith("#"):
                    continue
                for banned_hex in [*banned_list, *accidents]:
                    try:
                        dist = delta_e_00(test_hex, banned_hex)
                        if dist <= tolerance:
                            hit_str = f"{test_hex} (ΔE00={dist:.2f} to banned {banned_hex})"
                            if hit_str not in banned_hits:
                                banned_hits.append(hit_str)
                    except Exception:
                        continue

            passed = (de_actual <= tolerance) and (len(banned_hits) == 0)
            msg = (
                f"PASS: `{token_path}` (`{actual_val}`) matches `{expected}` (ΔE00={de_actual:.2f} ≤ {tolerance}) with 0 banned color hits."
                if passed
                else (
                    f"FAIL: `{token_path}` (`{actual_val}`) vs `{expected}` (ΔE00={de_actual:.2f}); "
                    f"banned hits: {banned_hits or 'none'}."
                )
            )
            findings.append(
                RuleCheckFinding(
                    rule_id=rule.id,
                    token_path=token_path,
                    check_type=check_type,
                    passed=passed,
                    severity=rule.severity,
                    expected=expected,
                    actual=actual_val,
                    delta_e_00=round(de_actual, 4),
                    banned_matches=banned_hits,
                    message=msg,
                )
            )

        elif check_type == "font_family":
            banned_font_hits: list[str] = []
            for test_f in [actual_val, *extra_fonts]:
                for bad_f in banned_list:
                    if test_f.strip().lower() == bad_f.strip().lower():
                        if bad_f not in banned_font_hits:
                            banned_font_hits.append(bad_f)

            passed = (
                actual_val.strip().lower() == expected.strip().lower()
                and len(banned_font_hits) == 0
            )
            msg = (
                f"PASS: `{token_path}` (`{actual_val}`) matches confirmed typeface `{expected}` and avoids {banned_list}."
                if passed
                else f"FAIL: `{token_path}` (`{actual_val}`) expected `{expected}`; banned hits: {banned_font_hits}."
            )
            findings.append(
                RuleCheckFinding(
                    rule_id=rule.id,
                    token_path=token_path,
                    check_type=check_type,
                    passed=passed,
                    severity=rule.severity,
                    expected=expected,
                    actual=actual_val,
                    banned_matches=banned_font_hits,
                    message=msg,
                )
            )

    blocking_failures = sum(
        1 for f in findings if not f.passed and f.severity == "blocking"
    )
    return RuleEvaluationReport(
        brand_id=brand.brand_id,
        passed=blocking_failures == 0,
        total_rules_checked=len(findings),
        blocking_failures=blocking_failures,
        findings=findings,
    )


def compile_sebastian_design_tokens(
    brand: BrandMaster,
    onboarding_profile: dict[str, Any] | None = None,
) -> CompiledDesignTokenBundle:
    """Compile Sebastian's `markedown.onboarding/v0.1` profile + `BrandMaster` into a complete DTCG + OKLCH Token Bundle."""
    raw_profile = load_or_synthesize_sebastian_profile(brand, onboarding_profile)
    c = brand.visuals.colors
    t = brand.visuals.typography
    ob = brand.onboarding
    avoid_colors = list(ob.avoid.colors) if ob else []

    # 1. Parse Sebastian's core measured/confirmed tokens
    parsed_tokens: list[SebastianToken] = []
    accident_colors: list[str] = []

    for raw_t in raw_profile.get("tokens", []):
        tok = _enrich_color_token_math(SebastianToken.model_validate(raw_t))
        parsed_tokens.append(tok)
        # Identify any stray/accident candidate (e.g. #0000EE link blue with share < 0.05)
        for cand in tok.score_breakdown:
            if not cand.declared and cand.share < 0.05 and cand.value.startswith("#"):
                if cand.value.upper() not in accident_colors:
                    accident_colors.append(cand.value.upper())

    # 2. Deterministically derive companion OKLCH tokens & typographic projection scales
    oklch_companions = derive_oklch_companion_tokens(
        primary_hex=c.primary,
        accent_hex=c.accent,
        text_hex=c.text_primary,
        background_hex=c.background,
        avoid_colors=[*avoid_colors, *accident_colors],
    )

    css_vars_base = brand.to_css_variables()
    slide_h1 = css_vars_base.get("--brand-slide-h1", "3.2rem")
    slide_h2 = css_vars_base.get("--brand-slide-h2", "1.9rem")
    slide_body = css_vars_base.get("--brand-slide-body", "1.12rem")

    # Add derived tokens into the unified DTCG token list so every UI/document slot has a deterministic token
    existing_paths = {tok.path for tok in parsed_tokens}
    supplemental_specs: list[dict[str, Any]] = [
        {
            "path": "color.secondary",
            "$type": "color",
            "value": c.secondary or oklch_companions["secondary"],
            "name": "Structural Navy",
            "role": "secondary",
            "context": "screen-light",
            "status": "derived",
            "confidence": 0.92,
            "declared": False,
        },
        {
            "path": "color.surface",
            "$type": "color",
            "value": c.surface or oklch_companions["surface"],
            "name": "Elevated Surface",
            "role": "surface",
            "context": "screen-light",
            "status": "derived",
            "confidence": 0.95,
            "declared": False,
        },
        {
            "path": "color.text.secondary",
            "$type": "color",
            "value": c.text_secondary,
            "name": "Muted Graphite",
            "role": "text_secondary",
            "context": "screen-light",
            "status": "measured",
            "confidence": 0.84,
            "declared": False,
        },
        {
            "path": "color.border",
            "$type": "color",
            "value": oklch_companions["border"],
            "name": "Rule & Hairline Border",
            "role": "divider",
            "context": "screen-light",
            "status": "derived",
            "confidence": 0.95,
            "declared": False,
        },
        {
            "path": "font.mono",
            "$type": "fontFamily",
            "value": t.mono_font,
            "name": "Technical Monospace",
            "role": "mono",
            "context": "screen-light",
            "status": "derived",
            "confidence": 0.9,
            "declared": False,
        },
        {
            "path": "scale.h1",
            "$type": "dimension",
            "value": t.scale.h1,
            "name": "Print Headline 1 Size",
            "role": "h1",
            "context": "print-a4",
            "status": "measured",
            "confidence": 1.0,
            "declared": True,
        },
        {
            "path": "scale.h2",
            "$type": "dimension",
            "value": t.scale.h2,
            "name": "Print Headline 2 Size",
            "role": "h2",
            "context": "print-a4",
            "status": "derived",
            "confidence": 0.9,
            "declared": False,
        },
        {
            "path": "scale.body",
            "$type": "dimension",
            "value": t.scale.body,
            "name": "Print Body Size",
            "role": "body",
            "context": "print-a4",
            "status": "measured",
            "confidence": 1.0,
            "declared": True,
        },
        {
            "path": "scale.slide.h1",
            "$type": "dimension",
            "value": slide_h1,
            "name": "16:9 Slide H1 Projection",
            "role": "slide_h1",
            "context": "screen-16x9",
            "status": "derived",
            "confidence": 1.0,
            "declared": False,
        },
        {
            "path": "scale.slide.h2",
            "$type": "dimension",
            "value": slide_h2,
            "name": "16:9 Slide H2 Projection",
            "role": "slide_h2",
            "context": "screen-16x9",
            "status": "derived",
            "confidence": 1.0,
            "declared": False,
        },
        {
            "path": "scale.slide.body",
            "$type": "dimension",
            "value": slide_body,
            "name": "16:9 Slide Body Projection",
            "role": "slide_body",
            "context": "screen-16x9",
            "status": "derived",
            "confidence": 1.0,
            "declared": False,
        },
        {
            "path": "layout.borderRadius",
            "$type": "dimension",
            "value": brand.visuals.layout_preferences.border_radius,
            "name": "Component Corner Radius",
            "role": "radius",
            "context": "screen-light",
            "status": "derived",
            "confidence": 0.9,
            "declared": False,
        },
    ]

    for spec in supplemental_specs:
        if spec["path"] not in existing_paths:
            parsed_tokens.append(
                _enrich_color_token_math(SebastianToken.model_validate(spec))
            )

    tokens_by_path: dict[str, dict[str, Any]] = {
        tok.path: tok.model_dump(mode="json", by_alias=True) for tok in parsed_tokens
    }

    parsed_rules = [
        SebastianRule.model_validate(r) for r in raw_profile.get("rules", [])
    ]
    parsed_exemplars = [
        SebastianExemplar.model_validate(e) for e in raw_profile.get("exemplars", [])
    ]

    rule_eval = evaluate_sebastian_rules(
        brand=brand,
        tokens_by_path=tokens_by_path,
        rules=parsed_rules,
        accident_colors=accident_colors,
    )

    # 3. Build unified CSS variables (both `--brand-*` contract variables and `--token-*` DTCG variables)
    css_variables = dict(css_vars_base)
    css_variables.update(
        {
            "--token-color-primary": c.primary,
            "--token-color-secondary": c.secondary or oklch_companions["secondary"],
            "--token-color-accent": c.accent,
            "--token-color-background": c.background,
            "--token-color-surface": c.surface or oklch_companions["surface"],
            "--token-color-border": oklch_companions["border"],
            "--token-color-text": c.text_primary,
            "--token-color-text-secondary": c.text_secondary,
            "--token-font-heading": css_vars_base["--brand-font-heading"],
            "--token-font-body": css_vars_base["--brand-font-body"],
            "--token-font-mono": css_vars_base["--brand-font-mono"],
            "--token-scale-h1-print": t.scale.h1,
            "--token-scale-h2-print": t.scale.h2,
            "--token-scale-body-print": t.scale.body,
            "--token-scale-h1-slide": slide_h1,
            "--token-scale-h2-slide": slide_h2,
            "--token-scale-body-slide": slide_body,
        }
    )

    # 4. Build W3C DTCG JSON with Sebastian's `$extensions.markedown` provenance
    def _dtcg_node(tok_path: str, fallback_val: str, fallback_type: str) -> dict[str, Any]:
        tok_data = tokens_by_path.get(tok_path)
        if not tok_data:
            return {"$value": fallback_val, "$type": fallback_type}
        return {
            "$value": tok_data["value"],
            "$type": tok_data["$type"],
            "$extensions": {
                "markedown": {
                    "path": tok_data["path"],
                    "name": tok_data.get("name"),
                    "role": tok_data.get("role"),
                    "context": tok_data.get("context"),
                    "status": tok_data.get("status"),
                    "confidence": tok_data.get("confidence"),
                    "declared": tok_data.get("declared"),
                    "evidence": tok_data.get("evidence", []),
                    "score_breakdown": tok_data.get("score_breakdown", []),
                    "oklch": tok_data.get("oklch"),
                    "lab": tok_data.get("lab"),
                }
            },
        }

    w3c_dtcg: dict[str, Any] = {
        "$schema": "https://tr.designtokens.org/format/",
        "$extensions": {
            "markedown.onboarding": {
                "schema": "markedown.onboarding/v0.1",
                "brand_id": brand.brand_id,
                "rule_set_version": ob.rule_set_version if ob else 2,
                "avoid": {
                    "colors": avoid_colors,
                    "fonts": list(ob.avoid.fonts) if ob else [],
                    "accident_colors": accident_colors,
                },
                "rules": [r.model_dump(mode="json") for r in parsed_rules],
                "exemplars": [e.model_dump(mode="json") for e in parsed_exemplars],
                "rule_evaluation": rule_eval.model_dump(mode="json"),
            }
        },
        "brand": {
            "meta": {
                "brand_id": {"$value": brand.brand_id, "$type": "string"},
                "name": {"$value": brand.identity.name, "$type": "string"},
                "archetype": {
                    "$value": brand.visuals.layout_preferences.style_archetype,
                    "$type": "string",
                },
            },
            "color": {
                "primary": _dtcg_node("color.primary", c.primary, "color"),
                "secondary": _dtcg_node("color.secondary", c.secondary, "color"),
                "accent": _dtcg_node("color.accent", c.accent, "color"),
                "background": _dtcg_node("color.background", c.background, "color"),
                "surface": _dtcg_node("color.surface", c.surface, "color"),
                "border": _dtcg_node("color.border", oklch_companions["border"], "color"),
                "text": {
                    "primary": _dtcg_node("color.text", c.text_primary, "color"),
                    "secondary": _dtcg_node(
                        "color.text.secondary", c.text_secondary, "color"
                    ),
                },
            },
            "typography": {
                "fontFamily": {
                    "heading": _dtcg_node("font.heading", t.heading_font, "fontFamily"),
                    "body": _dtcg_node("font.body", t.body_font, "fontFamily"),
                    "mono": _dtcg_node("font.mono", t.mono_font, "fontFamily"),
                },
                "fontSize": {
                    "h1": _dtcg_node("scale.h1", t.scale.h1, "dimension"),
                    "h2": _dtcg_node("scale.h2", t.scale.h2, "dimension"),
                    "body": _dtcg_node("scale.body", t.scale.body, "dimension"),
                    "slide_h1": _dtcg_node("scale.slide.h1", slide_h1, "dimension"),
                    "slide_h2": _dtcg_node("scale.slide.h2", slide_h2, "dimension"),
                    "slide_body": _dtcg_node("scale.slide.body", slide_body, "dimension"),
                },
            },
            "layout": {
                "borderRadius": _dtcg_node(
                    "layout.borderRadius",
                    brand.visuals.layout_preferences.border_radius,
                    "dimension",
                ),
                "density": {
                    "$value": brand.visuals.layout_preferences.density,
                    "$type": "string",
                },
            },
        },
        "sebastian_tokens": [
            tok.model_dump(mode="json", by_alias=True) for tok in parsed_tokens
        ],
    }

    return CompiledDesignTokenBundle(
        brand_id=brand.brand_id,
        brand_name=brand.identity.name,
        tokens=parsed_tokens,
        tokens_by_path=tokens_by_path,
        oklch_Derived=oklch_companions,
        rules=parsed_rules,
        exemplars=parsed_exemplars,
        accident_tokens_isolated=accident_colors,
        css_variables=css_variables,
        w3c_dtcg=w3c_dtcg,
        rule_evaluation=rule_eval,
    )
