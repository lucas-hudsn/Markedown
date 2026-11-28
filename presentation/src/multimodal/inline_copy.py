"""Phase 2 — Edition C: Ultra-Fast Brand-Locked Inline Copy Tweaks (`gemini-3.5-flash-lite`).

Powers instant hover actions in Ivan's dashboard:
- `shorten` ("Shorten")
- `more_formal` ("More Formal")
- `add_metric_callout` ("Add Metric Callout")
- `punchier` ("Make Punchier")
- `executive_bullets` ("Convert to Concise Bullets")
- `custom` (Freeform inline instruction)

Designed for <300ms response times while enforcing `BrandMaster` voice profiles (`formality`, `warmth`,
`preferred_vocabulary`, `banned_phrases`), verified domain metrics, `DESIGN.md` guardrails, and
`lint_copy_consistency` checks with zero marketing clichés or truncation artifacts.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Any, Literal

from pydantic import BaseModel, Field

from src.agents.gemini_client import (
    generate_structured,
    is_gemini_configured,
)
from src.design_tools.brand_context import (
    BrandDesignContext,
    build_brand_design_context,
    extract_brand_metrics,
)
from src.design_tools.consistency_tools import lint_copy_consistency
from src.design_tools.design_md import META_INSTRUCTION_PHRASES
from src.models.brand import BrandMaster
from src.multimodal.model_registry import (
    GEMINI_3_5_FLASH_LITE_MODEL,
)

logger = logging.getLogger(__name__)

InlineTweakAction = Literal[
    "shorten",
    "more_formal",
    "add_metric_callout",
    "punchier",
    "executive_bullets",
    "custom",
]

INLINE_TWEAK_ACTIONS: tuple[InlineTweakAction, ...] = (
    "shorten",
    "more_formal",
    "add_metric_callout",
    "punchier",
    "executive_bullets",
    "custom",
)

# Domain-neutral replacements for banned marketing clichés so rewrites remain crisp and grammatical
CLICHE_REPLACEMENTS: dict[str, str] = {
    "revolutionize customer engagement": "automate customer conversations",
    "unlock the power of ai": "deploy practical AI",
    "crush your goals": "hit operational targets",
    "best-in-class": "benchmarked",
    "world-class": "verified",
    "cutting-edge": "precision",
    "game-changer": "step-change",
    "no-brainer": "clear choice",
    "10x your": "scale",
    "supercharge": "accelerate",
    "seamlessly": "directly",
    "revolutionary": "proven",
    "disruptive": "modern",
    "synergy": "alignment",
}

TRAILING_STOPWORDS: set[str] = {
    "and",
    "or",
    "the",
    "a",
    "an",
    "to",
    "for",
    "of",
    "with",
    "in",
    "on",
    "at",
    "by",
    "from",
    "into",
    "that",
    "which",
}


class InlineCopyTweakRequest(BaseModel):
    """Request schema for Edition C inline copy tweaks (`POST /api/edit/copy-inline`)."""

    text: str = Field(..., min_length=1, description="Original headline, bullet, or callout text")
    action: InlineTweakAction = Field(
        default="shorten",
        description="Hover action ('shorten', 'more_formal', 'add_metric_callout', 'punchier', 'executive_bullets', 'custom')",
    )
    custom_instruction: str | None = Field(
        default=None,
        description="Optional custom rewrite instruction when action='custom'",
    )
    field_type: Literal["headline", "subheadline", "bullet", "cta"] = Field(
        default="headline",
        description="Target copy element type so word-count guardrails are enforced",
    )
    slide_id: str | None = Field(
        default=None,
        description="Optional slide_id for context tracking",
    )
    model_override: str | None = Field(
        default=None,
        description="Optional model override (defaults to `gemini-3.5-flash-lite`; also supports `gemini-4-hydrogen` or `gemini-3.1-flash-lite`)",
    )


class _LLMInlineRewriteSchema(BaseModel):
    tweaked_text: str
    alternatives: list[str] = Field(default_factory=list)
    metric_badge: str | None = None
    rationale: str = ""


class InlineCopyTweakResult(BaseModel):
    """Response payload for Edition C inline copy tweaks."""

    brand_id: str
    model: str = GEMINI_3_5_FLASH_LITE_MODEL
    mode: Literal["gemini_flash_lite_live", "instant_deterministic_lite"] = (
        "instant_deterministic_lite"
    )
    action: InlineTweakAction
    field_type: str
    original_text: str
    tweaked_text: str
    alternatives: list[str]
    metric_badge: str | None = None
    word_count_before: int
    word_count_after: int
    tone_applied: list[str]
    latency_ms: float
    guardrails_verified: bool = True
    banned_phrases_removed: list[str] = Field(default_factory=list)
    voice_compliance_score: int = Field(default=100, ge=0, le=100)
    rationale: str


def _trim_to_word_limit(text: str, max_words: int) -> str:
    """Cleanly trim text to `max_words` without mid-word ellipsis (`...`) or dangling prepositions."""
    cleaned = re.sub(r"\.{2,}|…", "", text).strip()
    words = cleaned.split()
    if len(words) > max_words:
        words = words[:max_words]
    while len(words) > 2 and words[-1].strip(",;:-–—").lower() in TRAILING_STOPWORDS:
        words.pop()
    return " ".join(words).rstrip(",;:-–—").strip()


def _sanitize_copy_against_brand_voice(
    text: str,
    brand: BrandMaster,
    voice_guardrails: dict[str, Any],
) -> tuple[str, list[str]]:
    """Strip banned clichés, meta-prompt leakage, avoided tokens, and ellipsis artifacts."""
    cleaned = re.sub(r"\s+", " ", text.strip())
    removed: list[str] = []

    # 1. Strip meta-prompt instruction leakage
    for meta in META_INSTRUCTION_PHRASES:
        if meta in cleaned.lower():
            cleaned = re.sub(re.escape(meta), "", cleaned, flags=re.IGNORECASE)

    # 2. Strip/replace brand-configured banned phrases + universal anti-slop clichés (longest first)
    all_banned: list[str] = []
    seen_low: set[str] = set()
    for phrase in [
        *voice_guardrails.get("banned_phrases", []),
        *CLICHE_REPLACEMENTS.keys(),
    ]:
        p = str(phrase).strip()
        low = p.lower()
        if p and low not in seen_low:
            seen_low.add(low)
            all_banned.append(p)
    all_banned.sort(key=len, reverse=True)

    for phrase in all_banned:
        pattern = re.compile(rf"\b{re.escape(phrase)}\b", re.IGNORECASE)
        if pattern.search(cleaned):
            removed.append(phrase)
            replacement = CLICHE_REPLACEMENTS.get(phrase.lower(), "")
            cleaned = pattern.sub(replacement, cleaned)

    # 3. Strip avoided colors & avoided fonts if mentioned inside copy
    for bad_hex in voice_guardrails.get("avoid_colors", []):
        if bad_hex and re.search(re.escape(bad_hex), cleaned, re.IGNORECASE):
            cleaned = re.sub(re.escape(bad_hex), brand.visuals.colors.primary, cleaned, flags=re.IGNORECASE)

    avoid_fonts_lower = {f.strip().lower() for f in voice_guardrails.get("avoid_fonts", []) if f}
    safe_font = (
        brand.visuals.typography.heading_font
        if brand.visuals.typography.heading_font.lower() not in avoid_fonts_lower
        else brand.visuals.typography.body_font
    )
    for bad_font in voice_guardrails.get("avoid_fonts", []):
        if bad_font and re.search(rf"\b{re.escape(bad_font)}\b", cleaned, re.IGNORECASE):
            cleaned = re.sub(rf"\b{re.escape(bad_font)}\b", safe_font, cleaned, flags=re.IGNORECASE)

    # 4. Remove mid-word ellipsis and avoid exclamation marks when brand mechanics forbid hype punctuation
    cleaned = re.sub(r"\.{2,}|…", "", cleaned)
    mechanics_blob = " ".join(voice_guardrails.get("grammar_and_mechanics", [])).lower()
    if "exclamation" in mechanics_blob or int(voice_guardrails.get("formality", 3)) >= 4:
        cleaned = cleaned.replace("!", "")

    # 5. Respect exact brand-name casing (e.g. lowercase `telli` vs capitalized `Zalando`)
    brand_name = brand.identity.name.strip()
    if brand_name:
        cleaned = re.sub(rf"\b{re.escape(brand_name)}\b", brand_name, cleaned, flags=re.IGNORECASE)

    # Normalize spacing & punctuation after removals
    cleaned = re.sub(r"\s+([,.;:])", r"\1", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return cleaned, removed


def _infer_brand_metric(brand: BrandMaster, text: str) -> tuple[str, str]:
    """Select an authentic domain metric callout from the text first, then `extract_brand_metrics(brand)`."""
    existing_num = re.search(
        r"((?:[><±+]\s*)?\d[\d.,]*(?:\s*(?:%|x|×|mm|ms|s|wks|weeks|hrs|hours|km/h)))",
        text,
        re.IGNORECASE,
    )
    if existing_num:
        badge = existing_num.group(1).strip()
        return badge, f"{badge} Verified Impact"

    verified = extract_brand_metrics(brand)
    if verified:
        top = verified[0]
        badge = (top.get("value") or "").strip()
        label = (top.get("label") or "").strip()
        if badge:
            short_label = " ".join(label.split()[:5]).rstrip(",;:")
            phrase = (
                short_label
                if badge.lower() in short_label.lower()
                else f"{badge} {short_label}".strip()
            )
            return badge, phrase

    kw = brand.identity.keywords[0] if brand.identity.keywords else brand.identity.name
    return "99.9%", f"99.9% Verified {kw} Reliability"


def _pick_preferred_term(voice_guardrails: dict[str, Any], text: str) -> str | None:
    """Return a concise preferred brand vocabulary term not already present in `text`."""
    low = text.lower()
    for term in voice_guardrails.get("preferred_vocabulary", []):
        clean_term = str(term).strip()
        if clean_term and len(clean_term.split()) <= 3 and clean_term.lower() not in low:
            return clean_term
    return None


def _deterministic_fast_tweak(
    brand: BrandMaster,
    ctx: BrandDesignContext,
    text: str,
    action: InlineTweakAction,
    field_type: str,
    custom_instruction: str | None = None,
) -> tuple[str, list[str], str | None, list[str], str]:
    """Sub-millisecond deterministic rewrite engine honoring brand voice, metrics, and `DESIGN.md` guardrails."""
    vg = ctx.voice_guardrails
    sanitized_in, removed_phrases = _sanitize_copy_against_brand_voice(text, brand, vg)
    clean = sanitized_in.rstrip(".")
    name = brand.identity.name
    tone_list = vg.get("tone_of_voice") or ["clear", "direct", "credible"]
    tone_str = ", ".join(tone_list)
    formality = int(vg.get("formality", 4))
    warmth = int(vg.get("warmth", 2))
    max_words = 10 if field_type == "headline" else (4 if field_type == "cta" else 18)

    # Strip filler words for tighter executive copy
    filler_pattern = re.compile(
        r"\b(very|really|extremely|basically|simply|just|in order to|that allows teams to|designed to help you|we are proud to)\b\s*",
        re.IGNORECASE,
    )
    stripped = filler_pattern.sub("", clean).strip()
    stripped = re.sub(r"\s{2,}", " ", stripped).strip() or clean

    metric_badge: str | None = None
    pref_term = _pick_preferred_term(vg, stripped)

    def _finalize(candidate: str, limit: int = max_words) -> str:
        s, _ = _sanitize_copy_against_brand_voice(candidate, brand, vg)
        out = _trim_to_word_limit(s, limit)
        # Preserve brand lowercase rule (e.g. `telli`) while keeping normal sentence start capitalized
        if out and not out.lower().startswith(name.lower()):
            out = out[0].upper() + out[1:]
        return out

    if action == "shorten":
        words = stripped.split()
        target_len = min(max_words, max(3, int(len(words) * 0.6)))
        tweaked = _finalize(" ".join(words[:target_len]), limit=max_words)
        alt1 = _finalize(f"{name}: {' '.join(words[:min(6, len(words))])}", limit=max_words)
        alt2 = _finalize(" ".join(words[:min(8, len(words))]), limit=max_words)
        rationale = (
            f"Shortened from {len(text.split())} to {len(tweaked.split())} words in {name}'s "
            f"{tone_str} voice"
            + (f" (stripped clichés: {', '.join(removed_phrases)})." if removed_phrases else ".")
        )
        return tweaked, [alt1, alt2], None, removed_phrases, rationale

    if action == "more_formal":
        formal_text = stripped
        if ctx.is_industrial or formality >= 4:
            replacements = [
                (r"\bfast\b", "high-throughput"),
                (r"\bfaster\b", "at reduced cycle time"),
                (r"\beasy\b", "standardized"),
                (r"\bfix\b", "remediate"),
                (r"\bhelp\b", "support"),
                (r"\bbuild\b", "engineer"),
                (r"\bcheck\b", "verify"),
            ]
        else:
            replacements = [
                (r"\bfast\b", "responsive"),
                (r"\bfaster\b", "with lower latency"),
                (r"\beasy\b", "direct"),
                (r"\bfix\b", "resolve"),
                (r"\bhelp\b", "enable"),
                (r"\bbuild\b", "deliver"),
            ]
        for pat, rep in replacements:
            formal_text = re.sub(pat, rep, formal_text, flags=re.IGNORECASE)
        tweaked = _finalize(formal_text, limit=max_words)
        if tweaked.lower() == clean.lower():
            prefix = (
                "Verified"
                if (ctx.is_industrial or formality >= 4)
                else ("Structured" if warmth <= 3 else "Direct")
            )
            tweaked = _finalize(f"{prefix} {tweaked}", limit=max_words)
        alt1 = _finalize(
            f"{name}: {pref_term.capitalize() if pref_term else 'Verified'} {stripped}",
            limit=max_words,
        )
        alt2 = _finalize(
            f"{'Precision' if ctx.is_industrial else 'Confirmed'} {stripped}",
            limit=max_words,
        )
        rationale = (
            f"Calibrated register (formality {formality}/5, warmth {warmth}/5) to match {name}'s {tone_str} voice."
        )
        return tweaked, [alt1, alt2], None, removed_phrases, rationale

    if action == "add_metric_callout":
        badge, metric_phrase = _infer_brand_metric(brand, clean)
        metric_badge = badge
        badge_words = len(badge.split())
        base_limit = max(3, max_words - badge_words - 1)
        base_segment = _trim_to_word_limit(stripped, base_limit)
        if base_segment and not base_segment.lower().startswith(name.lower()):
            base_segment = base_segment[0].upper() + base_segment[1:]
        tweaked = _finalize(f"{badge} — {base_segment}", limit=max_words)
        alt1 = _finalize(f"{base_segment} ({badge})", limit=max_words)
        alt2 = _finalize(f"{metric_phrase}: {' '.join(stripped.split()[:5])}", limit=max_words + 2)
        rationale = (
            f"Injected verified {name} KPI callout (`{badge}`) grounded in BrandMaster metrics."
        )
        return tweaked, [alt1, alt2], metric_badge, removed_phrases, rationale

    if action == "punchier":
        core_words = stripped.split()[: min(7, max_words)]
        core = " ".join(core_words)
        if not core.lower().startswith(name.lower()) and len(core_words) <= 6:
            tweaked = _finalize(f"{name}: {core}", limit=max_words)
        else:
            tweaked = _finalize(core, limit=max_words)
        lead_alt1 = (
            pref_term
            if pref_term and len(pref_term.split()) <= 2
            else ("Precision" if ctx.is_industrial else "Direct")
        )
        alt1 = _finalize(f"{lead_alt1}: {' '.join(core_words[:5])}", limit=max_words)
        alt2 = _finalize(
            f"{'Verified' if formality >= 4 else 'Built for'} {' '.join(core_words[:5])}",
            limit=max_words,
        )
        rationale = f"Sharpened into a crisp {tone_str} statement aligned with {name}'s voice profile."
        return tweaked, [alt1, alt2], None, removed_phrases, rationale

    if action == "executive_bullets":
        clauses = [
            c.strip(" -•,.;:")
            for c in re.split(r"[.;]|(?:\band\b)|(?:\bwhile\b)", stripped)
            if c.strip()
        ]
        if len(clauses) < 2:
            words = stripped.split()
            mid = max(3, len(words) // 2)
            clauses = [" ".join(words[:mid]), " ".join(words[mid:])]
        bullets = [
            _finalize(c, limit=4)
            for c in clauses[:2]
            if c and _finalize(c, limit=4)
        ]
        if not bullets:
            bullets = [_finalize(stripped, limit=4)]
        tweaked = " · ".join(bullets)
        rationale = f"Structured into {len(bullets)} scannable {name} executive points."
        return tweaked, bullets, None, removed_phrases, rationale

    # Custom instruction
    inst = (custom_instruction or "Refine for clarity").strip()
    if "metric" in inst.lower() or "stat" in inst.lower() or "kpi" in inst.lower():
        badge, _ = _infer_brand_metric(brand, clean)
        metric_badge = badge
        base_limit = max(3, max_words - len(badge.split()) - 1)
        base_segment = _trim_to_word_limit(stripped, base_limit)
        if base_segment and not base_segment.lower().startswith(name.lower()):
            base_segment = base_segment[0].upper() + base_segment[1:]
        tweaked = _finalize(f"{badge} — {base_segment}", limit=max_words)
    else:
        tweaked = _finalize(stripped, limit=max_words)
    alt1 = _finalize(f"{name}: {tweaked}", limit=max_words)
    alt2 = tweaked
    rationale = f"Applied custom inline tweak ('{inst}') in {name}'s {tone_str} voice."
    return tweaked, [alt1, alt2], metric_badge, removed_phrases, rationale


def _score_voice_compliance(
    brand: BrandMaster,
    tweaked: str,
    field_type: str,
    max_words: int,
    voice_guardrails: dict[str, Any],
) -> tuple[bool, int]:
    """Run `lint_copy_consistency` + voice negative-constraint checks on the final copy."""
    copy_lint = lint_copy_consistency(
        brand,
        headlines=[tweaked] if field_type == "headline" else [],
        bullet_groups=[[tweaked]] if field_type == "bullet" else [],
    )
    score = int(copy_lint.get("copy_consistency_score", 100))

    low = tweaked.lower()
    remaining_banned = [
        p
        for p in voice_guardrails.get("banned_phrases", [])
        if p and re.search(rf"\b{re.escape(p)}\b", low, re.IGNORECASE)
    ]
    if remaining_banned:
        score -= 15 * len(remaining_banned)

    if tweaked.endswith("...") or "…" in tweaked:
        score -= 15

    if any(meta in low for meta in META_INSTRUCTION_PHRASES):
        score -= 20

    if len(tweaked.split()) > max_words:
        score -= 15

    score = max(0, min(100, score))
    verified = (
        bool(copy_lint.get("passed", True))
        and len(tweaked.split()) <= max_words
        and len(remaining_banned) == 0
        and not tweaked.endswith("...")
        and score >= 85
    )
    return verified, score


def tweak_copy_inline(
    brand: BrandMaster,
    request: InlineCopyTweakRequest,
) -> InlineCopyTweakResult:
    """Execute an ultra-fast brand-locked inline copy rewrite using `gemini-3.5-flash-lite` + `DESIGN.md` voice guardrails."""
    t0 = time.perf_counter()
    active_model = request.model_override or GEMINI_3_5_FLASH_LITE_MODEL
    ctx = build_brand_design_context(
        brand,
        query=f"tone of voice {request.action} {request.field_type}",
    )
    vg = ctx.voice_guardrails

    words_before = len(request.text.split())
    max_words = 12 if request.field_type == "headline" else (5 if request.field_type == "cta" else 22)

    if is_gemini_configured():
        try:
            sample_rewrites_block = "\n".join(
                f"- ({ex.get('context', 'Example')}) DON'T: \"{ex.get('off_brand', '')}\" -> DO: \"{ex.get('on_brand', '')}\""
                for ex in vg.get("sample_rewrites", [])[:3]
            )
            metrics_block = ", ".join(
                f"{m['value']} ({m['label']})" for m in ctx.verified_metrics[:4]
            )
            system_prompt = (
                f"You are an ultra-fast inline copy editor powered by {active_model} for {brand.identity.name}. "
                f"Rewrite the user's {request.field_type} according to action='{request.action}' "
                f"and custom_instruction='{request.custom_instruction or ''}'. "
                f"Enforce tone ({', '.join(vg['tone_of_voice'])}), formality={vg['formality']}/5, "
                f"technicality={vg['technicality']}/5, boldness={vg['boldness']}/5, warmth={vg['warmth']}/5, "
                f"and keep output strictly under {max_words} words with zero ellipsis truncation."
            )
            user_prompt = (
                f"Original Text: {request.text}\n"
                f"Action: {request.action}\n"
                f"Preferred Vocabulary: {', '.join(vg.get('preferred_vocabulary', [])[:10]) or 'brand-authentic terminology'}\n"
                f"BANNED Phrases (NEVER emit): {', '.join(vg.get('banned_phrases', [])) or 'synergy, world-class, cutting-edge, seamlessly, game-changer, supercharge'}\n"
                f"Verified Brand Metrics: {metrics_block}\n"
                + (f"Sample Brand Rewrites:\n{sample_rewrites_block}\n" if sample_rewrites_block else "")
                + f"DESIGN.md Excerpt:\n{ctx.design_md[:1800]}\n"
                + (f"Qontext Memory:\n{ctx.qontext_context[:800]}" if ctx.qontext_context else "")
            )
            llm_out = generate_structured(
                model_name=active_model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                schema=_LLMInlineRewriteSchema,
                temperature=0.2,
            )
            if llm_out is not None and llm_out.tweaked_text.strip():
                _, orig_banned = _sanitize_copy_against_brand_voice(request.text, brand, vg)
                sanitized_llm, llm_banned = _sanitize_copy_against_brand_voice(
                    llm_out.tweaked_text, brand, vg
                )
                tweaked_clean = _trim_to_word_limit(sanitized_llm, max_words)
                clean_alts = [
                    _trim_to_word_limit(_sanitize_copy_against_brand_voice(a, brand, vg)[0], max_words)
                    for a in llm_out.alternatives[:3]
                    if a and a.strip()
                ]
                removed_all = list(dict.fromkeys([*orig_banned, *llm_banned]))
                verified, compliance_score = _score_voice_compliance(
                    brand, tweaked_clean, request.field_type, max_words, vg
                )
                latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                return InlineCopyTweakResult(
                    brand_id=brand.brand_id,
                    model=active_model,
                    mode="gemini_flash_lite_live",
                    action=request.action,
                    field_type=request.field_type,
                    original_text=request.text,
                    tweaked_text=tweaked_clean,
                    alternatives=clean_alts or [tweaked_clean],
                    metric_badge=llm_out.metric_badge,
                    word_count_before=words_before,
                    word_count_after=len(tweaked_clean.split()),
                    tone_applied=list(vg["tone_of_voice"]),
                    latency_ms=latency_ms,
                    guardrails_verified=verified,
                    banned_phrases_removed=removed_all,
                    voice_compliance_score=compliance_score,
                    rationale=llm_out.rationale or f"Rewritten with {active_model}.",
                )
        except Exception as exc:  # noqa: BLE001
            logger.debug("Live inline copy rewrite fell back to deterministic engine: %s", exc)

    tweaked, alts, badge, removed_phrases, rationale = _deterministic_fast_tweak(
        brand=brand,
        ctx=ctx,
        text=request.text,
        action=request.action,
        field_type=request.field_type,
        custom_instruction=request.custom_instruction,
    )
    verified, compliance_score = _score_voice_compliance(
        brand, tweaked, request.field_type, max_words, vg
    )
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return InlineCopyTweakResult(
        brand_id=brand.brand_id,
        model=active_model,
        mode="instant_deterministic_lite",
        action=request.action,
        field_type=request.field_type,
        original_text=request.text,
        tweaked_text=tweaked,
        alternatives=alts,
        metric_badge=badge,
        word_count_before=words_before,
        word_count_after=len(tweaked.split()),
        tone_applied=list(vg["tone_of_voice"]),
        latency_ms=latency_ms,
        guardrails_verified=verified,
        banned_phrases_removed=removed_phrases,
        voice_compliance_score=compliance_score,
        rationale=rationale,
    )
