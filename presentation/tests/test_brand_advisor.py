"""Automated tests for the Cross-Track Brand Advice Agent (`BrandAdvisor`) and `/api/advisor/*` router."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient
from src.agents.advisor import brand_advisor as advisor_mod
from src.agents.advisor.brand_advisor import (
    ALL_ADVISOR_LENSES,
    ProposedBrandPatch,
    _GeminiChatSynthesis,
    _GeminiStrategicRecDraft,
    _GeminiStrategicSynthesis,
    advise_brand,
    apply_advisor_recommendation,
    chat_brand_advisor,
)
from src.api.advisor_router import router as advisor_router
from src.context.brand_store import PROJECT_ROOT, REPO_ROOT, load_brand
from src.design_tools.consistency_tools import contrast_ratio
from src.models.brand import BrandMaster


def _build_test_client() -> TestClient:
    app = FastAPI()
    app.include_router(advisor_router)
    return TestClient(app)


def _build_misaligned_synthetic_brand() -> BrandMaster:
    """Build an intentionally misaligned synthetic brand triggering criticals across all lenses."""
    return BrandMaster.model_validate(
        {
            "brand_id": "broken-cnc-demo",
            "source_url": "https://broken-cnc.example.de",
            "identity": {
                "name": "Bruchwerk CNC",
                "tagline": "World-class cutting-edge synergy 10x manufacturing",
                "mission": "Disruptive revolutionary CNC parts for DACH industrial machine builders.",
                "target_audience": "Industrial CNC machine builders and technical procurement in DACH",
                "tone_of_voice": ["authoritative", "warm", "engineering-led"],
                "keywords": ["synergy", "precision"],
                "personas": [],
                "messaging_pillars": [],
                "competitor_positioning": [],
                "voice_profile": {
                    "formality": 1,
                    "technicality": 2,
                    "boldness": 2,
                    "warmth": 1,
                    "banned_phrases": [],
                    "sample_rewrites": [],
                },
                "locale_profile": {
                    "locale_code": "en-DE",
                    "region_archetype": "dach_industrial_b2b",
                    "salutation_register": "formal_title_last_name",
                    "persuasion_style": "understated_engineering_proof",
                },
            },
            "visuals": {
                "colors": {
                    "primary": "#2E69FA",  # Drifted within ΔE00 < 5 of avoid color #2F6BFF
                    "secondary": "#2D67F5",  # Near-duplicate of primary
                    "accent": "#FDE047",  # Bright yellow trap on white with no rationing rule
                    "background": "#FFFFFF",
                    "surface": "#FFFFFF",  # No surface differentiation
                    "text_primary": "#FACC15",  # Low-contrast yellow text on white (< 2:1)
                    "text_secondary": "#FEF08A",  # Very low-contrast yellow secondary text
                },
                "typography": {
                    "heading_font": "Arial",  # Explicitly avoided!
                    "body_font": "Inter",
                    "mono_font": "JetBrains Mono",
                    "scale": {
                        "h1": "18px",  # Weak ratio: 18/16 = 1.125x < 1.5x
                        "h2": "15px",  # Weak ratio: 15/16 = 0.94x < 1.15x
                        "body": "16px",
                    },
                    "font_stacks": {
                        "body": {
                            "name": "Inter",
                            "fallback_stack": "'Inter', Arial, sans-serif",
                        }
                    },
                },
                "layout_preferences": {
                    "border_radius": "24px",  # Pill radius clashing with industrial DACH
                    "style_archetype": "bold-modern",  # Playful archetype clashing with industrial DACH
                    "density": "balanced",
                },
            },
            "learned_preferences": {
                "presentation_rules": [],
                "visual_edit_rules": [],
                "document_rules": [],
                "copywriting_rules": [],
            },
            "onboarding": {
                "summary": "Bruchwerk CNC machines parts for industrial machine builders.",
                "sector": {
                    "sector": "Manufacturing, wholesale and industrial",
                    "family": "Manufacturing",
                    "category": "Machine shop",
                    "confidence": 0.92,
                },
                "palette": [
                    {
                        "token": "color.primary",
                        "name": "Measured Blue",
                        "value": "#003A9B",
                        "status": "declared",
                    }
                ],
                "field_status": {
                    "visuals.colors.primary": "open_question",
                    "visuals.assets.logo_light": "picked_by_model",
                    "visuals.typography.mono_font": "not_found",
                },
                "avoid": {
                    "colors": ["#2F6BFF"],
                    "fonts": ["Arial"],
                },
                "open_questions": 3,
                "source_notes": ["Website blue #2E69FA conflicts with brochure #003A9B"],
            },
        }
    )


def test_gold_standard_mustermann_high_score_zero_false_criticals() -> None:
    mustermann = load_brand(PROJECT_ROOT / "data" / "sample_master_brand.json")
    report = advise_brand(mustermann, context_stage="platform", use_llm=False)

    assert report.brand_id == "mustermann-prazisionstechnik"
    assert report.model_used == "deterministic-offline"
    assert len(report.lens_scores) == len(ALL_ADVISOR_LENSES)
    assert report.design_md_score == 100
    assert report.overall_alignment_score >= 90

    criticals = [r for r in report.recommendations if r.severity == "critical"]
    strengths = [r for r in report.recommendations if r.severity == "strength"]
    assert criticals == [], f"Unexpected false-positive criticals on Mustermann: {[c.id for c in criticals]}"
    assert len(strengths) >= 4
    assert "Mustermann" in report.executive_summary


def test_telli_curated_and_onboarding_clean_diagnostics() -> None:
    telli_curated_path = PROJECT_ROOT / "data" / "telli_master_brand.json"
    if telli_curated_path.is_file():
        telli_curated = load_brand(telli_curated_path)
        report = advise_brand(telli_curated, context_stage="platform", use_llm=False)
        assert report.brand_id == "telli"
        assert report.overall_alignment_score >= 85
        assert [r for r in report.recommendations if r.severity == "critical"] == []
        assert any(r.severity == "strength" for r in report.recommendations)

    telli_onboarding_path = REPO_ROOT / "onboarding" / "local-examples" / "telli" / "output" / "master_brand.json"
    if telli_onboarding_path.is_file():
        telli_ob = load_brand(telli_onboarding_path)
        ob_report = advise_brand(telli_ob, context_stage="onboarding", use_llm=False)
        assert ob_report.brand_id == "telli"
        assert len(ob_report.lens_scores) == 6
        assert 0 <= ob_report.overall_alignment_score <= 100
        # Real onboarding file has open_question + picked_by_model fields and missing v2 personas/legal
        rec_ids = {r.id for r in ob_report.recommendations}
        assert "drift-field-status-open-question" in rec_ids or "drift-field-status-model-picked" in rec_ids
        assert any(r.lens == "strategic_completeness" for r in ob_report.recommendations)


def test_misaligned_synthetic_brand_flags_all_lenses_with_executable_patches() -> None:
    broken = _build_misaligned_synthetic_brand()
    recent_artifacts = [
        {
            "artifact_id": "deck-01",
            "critic_score": 58,
            "findings": ["Header overflows slide safe area", "Low contrast yellow body copy"],
        },
        {
            "artifact_id": "deck-02",
            "critic_score": 71,
            "findings": ["Header overflows slide safe area"],
        },
    ]
    report = advise_brand(
        broken,
        context_stage="pre_generation",
        recent_artifacts=recent_artifacts,
        use_llm=False,
    )

    assert report.overall_alignment_score < 55
    rec_by_id = {r.id: r for r in report.recommendations}
    critical_lenses = {r.lens for r in report.recommendations if r.severity == "critical"}

    # Audience fit criticals
    assert "audience-industrial-archetype-mismatch" in rec_by_id
    assert "audience-industrial-pill-radius" in rec_by_id
    assert "audience-industrial-low-formality" in rec_by_id
    assert "audience-slider-warmth-contradiction" in rec_by_id

    # Color consistency criticals (avoid drift + WCAG yellow text + yellow accent trap)
    assert "color-avoid-drift-primary" in rec_by_id
    assert "color-wcag-text-primary-bg" in rec_by_id
    assert "color-wcag-text-secondary-bg" in rec_by_id
    assert "color-accent-yellow-trap" in rec_by_id

    # Typography criticals (avoided font Arial active & in fallback + weak scale)
    assert "typo-avoid-font-heading_font" in rec_by_id
    assert "typo-avoid-fallback-body" in rec_by_id
    assert "typo-weak-h1-ratio" in rec_by_id

    # Voice criticals (hype clichés in tagline/mission)
    assert "voice-cliche-detected" in rec_by_id
    assert rec_by_id["voice-cliche-detected"].severity == "critical"

    # Cross-source drift criticals (DESIGN.md + palette drift + open questions + low artifact score)
    assert "drift-onboarding-open-questions" in rec_by_id
    assert "drift-palette-primary" in rec_by_id
    assert "drift-recent-artifact-low-score" in rec_by_id
    assert "drift-repeated-artifact-finding" in rec_by_id

    # Criticals span at least 5 lenses and carry executable patches
    assert {
        "audience_fit",
        "color_consistency",
        "typography_hierarchy",
        "voice_differentiation",
        "cross_source_drift",
    }.issubset(critical_lenses)

    patchable_criticals = [
        r for r in report.recommendations if r.severity == "critical" and r.proposed_patch is not None
    ]
    assert len(patchable_criticals) >= 8

    # Verify applying the WCAG text_primary patch actually restores >= 4.5:1 contrast
    wcag_patch = rec_by_id["color-wcag-text-primary-bg"].proposed_patch
    assert wcag_patch is not None
    applied = apply_advisor_recommendation(
        broken,
        wcag_patch,
        brand_path=None,
        save=False,
        recommendation_id="color-wcag-text-primary-bg",
    )
    new_tp = applied.updated_brand["visuals"]["colors"]["text_primary"]
    assert contrast_ratio(new_tp, "#FFFFFF") >= 4.5


def test_api_inline_onboarding_advise_chat_and_apply(tmp_path: Path) -> None:
    client = _build_test_client()
    mustermann_raw = json.loads(
        (PROJECT_ROOT / "data" / "sample_master_brand.json").read_text(encoding="utf-8")
    )

    # 1. Inline brand dict via POST /api/advisor/advise (live Onboarding mid-session flow)
    inline_payload = json.loads(json.dumps(mustermann_raw))
    inline_payload["visuals"]["colors"]["text_secondary"] = "#CBD5E1"  # Failing contrast on #FFFFFF
    resp = client.post(
        "/api/advisor/advise",
        json={
            "brand": inline_payload,
            "context_stage": "onboarding",
            "focus_lenses": ["color_consistency", "typography_hierarchy"],
            "use_llm": False,
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["context_stage"] == "onboarding"
    assert [ls["lens"] for ls in body["lens_scores"]] == [
        "color_consistency",
        "typography_hierarchy",
    ]
    ts_rec = next(r for r in body["recommendations"] if r["id"] == "color-wcag-text-secondary-bg")
    assert ts_rec["proposed_patch"]["field_patches"]["visuals"]["colors"]["text_secondary"]

    # 2. Path traversal blocked with 400 (CWE-22)
    bad_path_resp = client.post(
        "/api/advisor/advise",
        json={"brand_path": "../.env", "use_llm": False},
    )
    assert bad_path_resp.status_code == 400

    # 3. Conversational brand strategy via POST /api/advisor/chat
    chat_resp = client.post(
        "/api/advisor/chat",
        json={
            "brand": inline_payload,
            "message": "Why is our secondary text failing WCAG color contrast on white?",
            "use_llm": False,
        },
    )
    assert chat_resp.status_code == 200
    chat_body = chat_resp.json()
    assert chat_body["model_used"] == "deterministic-offline"
    assert "text_secondary" in chat_body["reply"] or "contrast" in chat_body["reply"].lower()
    assert len(chat_body["cited_findings"]) >= 1
    assert any(r["id"] == "color-wcag-text-secondary-bg" for r in chat_body["suggested_recommendations"])

    # 4. File-backed POST /api/advisor/apply updating tokens + adding scoped rule + passing DESIGN.md lint
    temp_brand_file = tmp_path / "mustermann_advisor_test.json"
    temp_brand_file.write_text(json.dumps(inline_payload, indent=2), encoding="utf-8")

    fixed_hex = ts_rec["proposed_patch"]["field_patches"]["visuals"]["colors"]["text_secondary"]
    apply_resp = client.post(
        "/api/advisor/apply",
        json={
            "brand_path": str(temp_brand_file),
            "recommendation_id": "color-wcag-text-secondary-bg",
            "persist": True,
            "proposed_patch": {
                "field_patches": {"visuals": {"colors": {"text_secondary": fixed_hex}}},
                "rule_to_add": f"Enforce WCAG AA text_secondary ({fixed_hex}) on light paper surfaces.",
                "rule_scope": "document_rules",
                "preview_summary": f"Update text_secondary to {fixed_hex} and add document rule.",
            },
        },
    )
    assert apply_resp.status_code == 200
    apply_body = apply_resp.json()
    assert apply_body["status"] == "applied"
    assert apply_body["persisted"] is True
    assert apply_body["design_md_valid_after"] is True
    assert apply_body["design_md_score_after"] == 100
    assert apply_body["rule_scope"] == "document_rules"
    assert apply_body["qontext_synced"] is True

    # Confirm persisted file on disk actually carries the updated token and scoped rule
    persisted_json = json.loads(temp_brand_file.read_text(encoding="utf-8"))
    assert persisted_json["visuals"]["colors"]["text_secondary"] == fixed_hex
    assert (
        f"Enforce WCAG AA text_secondary ({fixed_hex}) on light paper surfaces."
        in persisted_json["learned_preferences"]["document_rules"]
    )
    assert contrast_ratio(fixed_hex, "#FFFFFF") >= 4.5

    # 5. Inline POST /api/advisor/apply works cleanly without writing to disk
    inline_apply_resp = client.post(
        "/api/advisor/apply",
        json={
            "brand": inline_payload,
            "proposed_patch": ProposedBrandPatch(
                field_patches={"visuals": {"colors": {"text_secondary": fixed_hex}}},
                rule_to_add="Inline preview rule.",
                rule_scope="copywriting_rules",
                preview_summary="Inline preview update.",
            ).model_dump(mode="json"),
        },
    )
    assert inline_apply_resp.status_code == 200
    assert inline_apply_resp.json()["persisted"] is False
    assert inline_apply_resp.json()["updated_brand"]["visuals"]["colors"]["text_secondary"] == fixed_hex


def test_mocked_gemini_strategic_enrichment_and_fallback(monkeypatch: Any) -> None:
    mustermann = load_brand(PROJECT_ROOT / "data" / "sample_master_brand.json")
    calls: list[str] = []

    def fake_generate_structured(
        model_name: str,
        system_prompt: str,
        user_prompt: str,
        schema: type[Any],
        temperature: float = 0.25,
        tool_declarations: Any = None,
    ) -> Any:
        calls.append(model_name)
        if schema is _GeminiStrategicSynthesis:
            # First call simulates carbon returning None -> should fall back to neon
            if model_name == advisor_mod.GEMINI_4_CARBON_TOOL_MODEL and len(calls) == 1:
                return None
            return _GeminiStrategicSynthesis(
                executive_summary=(
                    "Creative Director verdict: Mustermann's Swiss engineering discipline is rare in DACH "
                    "precision machining; double down on metrology proof photography in keynote covers."
                ),
                strategic_recommendations=[
                    _GeminiStrategicRecDraft(
                        id="audience-fit-strength",  # Intentional collision to verify deduplication!
                        severity="opportunity",
                        lens="audience_fit",
                        title="Elevate Zeiss CMM metrology proof into Slide 1 hero narrative",
                        diagnosis=(
                            "Both buyer personas prioritize ± 0.01 mm verification, yet metrology proof is strongest "
                            "when surfaced on the opening cover."
                        ),
                        audience_impact="Captures lead mechanical engineers within the first 5 seconds of a pitch.",
                        rule_to_add="Feature a calibrated ± 0.01 mm metrology proof datum on Slide 1 cover decks.",
                        rule_scope="presentation_rules",
                        patch_preview="Add Slide 1 metrology proof rule.",
                    )
                ],
            )
        if schema is _GeminiChatSynthesis:
            return _GeminiChatSynthesis(
                reply="Mustermann's Signal Blue (#0050D8) and 0px Swiss geometry already score 100/100 on DESIGN.md.",
                cited_finding_ids=["color-consistency-strength"],
                suggested_recommendation_ids=["color-consistency-strength"],
            )
        return None

    monkeypatch.setattr(advisor_mod, "is_gemini_configured", lambda: True)
    monkeypatch.setattr(advisor_mod, "generate_structured", fake_generate_structured)

    report = advise_brand(mustermann, context_stage="platform", use_llm=True)
    assert calls == [advisor_mod.GEMINI_4_CARBON_TOOL_MODEL, advisor_mod.GEMINI_4_NEON_TOOL_MODEL]
    assert report.model_used == advisor_mod.GEMINI_4_NEON_TOOL_MODEL
    assert "Creative Director verdict" in report.executive_summary

    gemini_recs = [r for r in report.recommendations if r.source == "gemini_strategic"]
    assert len(gemini_recs) == 1
    assert gemini_recs[0].id != "audience-fit-strength"  # Deduplicated cleanly!
    assert gemini_recs[0].proposed_patch is not None
    assert gemini_recs[0].proposed_patch.rule_scope == "presentation_rules"

    # Verify chat also uses mocked Gemini cleanly
    chat_res = chat_brand_advisor(mustermann, "How strong is our visual identity?", use_llm=True)
    assert chat_res.model_used == advisor_mod.GEMINI_4_CARBON_TOOL_MODEL
    assert "#0050D8" in chat_res.reply
    assert any("color-consistency-strength" in c for c in chat_res.cited_findings)


def test_consumer_playful_brand_with_clinical_posture_and_brand_id_lookup() -> None:
    consumer_clinical = BrandMaster.model_validate(
        {
            "brand_id": "zest-soda-consumer",
            "identity": {
                "name": "Zest Soda",
                "tagline": "Sparkling botanical sodas brewed for sunny afternoons.",
                "mission": "Craft bright, low-sugar consumer beverages for lifestyle retail.",
                "target_audience": "Playful Gen-Z consumer lifestyle buyers",
                "tone_of_voice": ["playful", "warm"],
                "voice_profile": {"formality": 5, "technicality": 1, "boldness": 4, "warmth": 2},
                "locale_profile": {
                    "locale_code": "en-US",
                    "region_archetype": "global_velocity_b2c",
                    "persuasion_style": "aspirational_lifestyle_outcome",
                },
            },
            "visuals": {
                "layout_preferences": {
                    "border_radius": "0px",
                    "style_archetype": "minimal-technical",
                    "density": "compact",
                }
            },
        }
    )
    report = advise_brand(consumer_clinical, focus_lenses=["audience_fit"], use_llm=False)
    rec_ids = {r.id for r in report.recommendations}
    assert "audience-consumer-clinical-mismatch" in rec_ids
    assert "audience-slider-warmth-contradiction" in rec_ids

    client = _build_test_client()
    resp = client.post(
        "/api/advisor/advise",
        json={"brand_id": "mustermann-prazisionstechnik", "use_llm": False},
    )
    assert resp.status_code == 200
    assert resp.json()["brand_id"] == "mustermann-prazisionstechnik"
    assert resp.json()["overall_alignment_score"] >= 90

