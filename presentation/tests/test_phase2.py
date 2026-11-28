"""Comprehensive End-to-End Test Suite for Phase 2: Optional Gemini Editions & Multimodal Enhancements.

Verifies:
- Gemini 4 (`gemini-4-neon`, `gemini-4-hydrogen`, `gemini-4-carbon`, `gemini-4-argon`),
  `gemini-3.5-flash-lite`, Nano Banana (`gemini-nano-banana-2.1`, `gemini-3-pro-image`,
  `gemini-3.1-flash-lite-image`), `gemini-omni-1.2-flash`, and `genie-4` / `veo-3.0-generate-001` routing.
- Edition A:
  1. Scraped Asset Harmonization (`POST /api/edit/visual/harmonize`)
  2. Creative Logo Application & Compositing (`POST /api/edit/visual/logo-composite`)
  3. Conversational Micro-Edits in Ivan's Dashboard (`POST /api/edit/visual/micro-edit`)
- Edition B:
  Multimodal Vision Critic (`POST /api/critic/vision` powered by `gemini-4-neon` Vision)
- Edition C:
  Ultra-Fast Inline Copy Tweaks (`POST /api/edit/copy-inline` powered by `gemini-3.5-flash-lite` & `gemini-4-hydrogen`)
- Edition D:
  Motion & Voice Stretch Goals (`POST /api/generate/motion` with Veo 3 & Genie 4, and
  `POST /api/live/voice-turn` with `gemini-omni-1.2-flash` Live Audio)
"""

from __future__ import annotations

import base64
from pathlib import Path

from fastapi.testclient import TestClient

from src.api.server import app
from src.context.brand_store import (
    DEFAULT_BRAND_PATH,
    ONBOARDING_EXAMPLE_BRAND_PATH,
    load_brand,
    save_brand,
)


def test_phase2_gemini_4_and_media_model_catalog() -> None:
    """Verify the Gemini 4 (Neon, Hydrogen, Carbon, Argon) & Media/World model catalog endpoint."""
    client = TestClient(app)
    resp = client.get("/api/models/gemini-suite")
    assert resp.status_code == 200
    data = resp.json()

    routing = data["default_routing"]
    assert routing["frontier_multimodal_neon"] == "gemini-4-neon"
    assert routing["fast_agentic_hydrogen"] == "gemini-4-hydrogen"
    assert routing["deep_reasoning_carbon"] == "gemini-4-carbon"
    assert routing["narrative_orchestrator"] == "gemini-4-argon"
    assert routing["inline_copy_flash_lite"] == "gemini-3.5-flash-lite"
    assert routing["image_editor_nano_banana_2_1"] == "gemini-nano-banana-2.1"
    assert routing["image_studio_pro_4k"] == "gemini-3-pro-image"
    assert routing["image_ultra_low_latency"] == "gemini-3.1-flash-lite-image"
    assert routing["omni_live_audio_vision"] == "gemini-omni-1.2-flash"
    assert routing["world_simulator_genie_4"] == "genie-4"

    models = data["models"]
    assert models["gemini-4-neon"]["default_thinking_level"] == "high"
    assert "xhigh" in models["gemini-4-neon"]["supported_thinking_levels"]
    assert models["gemini-4-hydrogen"]["input_cost_per_1m_usd"] == 1.50
    assert models["gemini-4-carbon"]["input_cost_per_1m_usd"] == 2.00
    assert models["gemini-3.5-flash-lite"]["input_cost_per_1m_usd"] == 0.30


def test_phase2_edition_a_nano_banana_workflows() -> None:
    """Verify Edition A: Scraped Asset Harmonization, Creative Logo Compositing, and Conversational Micro-Edits."""
    client = TestClient(app)
    original_brand = load_brand(DEFAULT_BRAND_PATH)

    try:
        # Use Case 1: Scraped Asset Harmonization (Nano Banana 2.1)
        harm_resp = client.post(
            "/api/edit/visual/harmonize",
            json={
                "image_urls": ["https://acme.example.com/hero.png"],
                "frame_style": "dark-mode browser frame with subtle accent rim glow",
                "logo_mode": "ui_header_badge",
                "use_pro": False,
                "persist_to_brand": False,
            },
        )
        assert harm_resp.status_code == 200
        harm_data = harm_resp.json()["result"]
        assert harm_data["model"] == "gemini-nano-banana-2.1"
        assert harm_data["total_harmonized"] == 1
        item = harm_data["harmonized_assets"][0]
        assert item["palette_injected"]["primary"] == "#0050D8"
        assert item["palette_injected"]["accent"] == "#FFB000"
        assert Path(item["harmonized_asset_path"]).exists()

        # Use Case 2: Creative Logo Application & Compositing across modes (`apparel_stitch` & `product_emboss`)
        for mode in ("apparel_stitch", "product_emboss", "subtle_watermark"):
            comp_resp = client.post(
                "/api/edit/visual/logo-composite",
                json={
                    "prompt": f"Studio merch mockup for {mode}",
                    "logo_mode": mode,
                    "surface_theme": "dark",
                    "use_pro": True,
                },
            )
            assert comp_resp.status_code == 200
            comp_data = comp_resp.json()["result"]
            assert comp_data["model"] == "gemini-3-pro-image"
            assert comp_data["logo_mode"] == mode
            assert comp_data["contrast_ratio_on_surface"] >= 4.5
            assert Path(comp_data["asset_path"]).exists()

        # Use Case 3: Conversational Micro-Edits (`gemini-3.1-flash-lite-image` & `gemini-nano-banana-2.1`)
        micro_resp = client.post(
            "/api/edit/visual/micro-edit",
            json={
                "instruction": "Highlight tolerance callout in #FFB000 and add 3D CMM fixture",
                "image_url": "https://mustermann-praezision.de/hero.png",
                "use_lite": True,
                "save_as_visual_rule": True,
            },
        )
        assert micro_resp.status_code == 200
        micro_data = micro_resp.json()["result"]
        assert micro_data["model"] == "gemini-3.1-flash-lite-image"
        assert micro_data["saved_to_visual_edit_rules"] is True
        assert "#FFB000" in micro_data["applied_hex_tokens"]
        assert Path(micro_data["asset_path"]).exists()
    finally:
        save_brand(original_brand, DEFAULT_BRAND_PATH)


def test_phase2_edition_b_multimodal_vision_critic() -> None:
    """Verify Edition B: Multimodal Vision Critic (`gemini-4-neon` Vision) catches contrast, overflow, logo & avoid-color bugs."""
    client = TestClient(app)

    # 1. Clean on-brand slide passes vision inspection
    clean_resp = client.post(
        "/api/critic/vision",
        json={
            "slide": {
                "slide_id": "slide-clean",
                "layout_type": "hero_title",
                "theme_variant": "dark",
                "headline": "Acme Corp: Autonomous Engineering Velocity",
                "subheadline": "Zero-ops workflow automation for platform teams",
                "body_blocks": [
                    "10x faster deployment pipelines",
                    "100% deterministic policy guardrails",
                    "Shared Qontext memory across agents",
                ],
            },
            "thinking_level": "high",
        },
    )
    assert clean_resp.status_code == 200
    clean_report = clean_resp.json()["vision_critique"]
    assert clean_report["model"] == "gemini-4-neon"
    assert clean_report["thinking_level"] == "high"
    assert clean_report["passed"] is True
    assert clean_report["visual_score"] >= 85
    assert Path(clean_report["snapshot_path"]).exists()

    # 2. Defective slide with low contrast, overflowing headline, wrong logo polarity, and rejected onboarding color is caught
    bad_resp = client.post(
        "/api/critic/vision",
        json={
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "slide": {
                "slide_id": "slide-defective",
                "layout_type": "split_feature",
                "theme_variant": "dark",
                "headline": (
                    "Mustermann Präzisionstechnik Extremely Long Overflowing Headline That Exceeds "
                    "The Safe Two Line Bounding Box On A Standard 1280x720 Projection Canvas"
                ),
                "subheadline": "Subheadline",
                "body_blocks": ["Point 1", "Point 2", "Point 3", "Point 4", "Point 5"],
                "visual_prompt": "Render background in #2F6BFF rejected blue",
            },
            "foreground_hex_override": "#1E293B",
            "background_hex_override": "#0F172A",
            "logo_variant_override": "https://mustermann.de/logo-light.svg",
            "model_override": "gemini-4-carbon",
        },
    )
    assert bad_resp.status_code == 200
    bad_report = bad_resp.json()["vision_critique"]
    assert bad_report["model"] == "gemini-4-carbon"
    assert bad_report["passed"] is False
    issue_categories = {i["category"] for i in bad_report["issues"]}
    assert "low_contrast_over_image" in issue_categories
    assert "headline_overflow" in issue_categories
    assert "off_brand_visual_color" in issue_categories
    assert "layout_crowding" in issue_categories


def test_phase2_edition_c_inline_copy_tweaks_sub_300ms() -> None:
    """Verify Edition C: Ultra-Fast Inline Copy Tweaks (`gemini-3.5-flash-lite` & `gemini-4-hydrogen`) under 300ms."""
    client = TestClient(app)

    actions = [
        ("shorten", None),
        ("more_formal", None),
        ("add_metric_callout", None),
        ("punchier", None),
        ("executive_bullets", None),
        ("custom", "Add a verifiable metric callout for enterprise buyers"),
    ]
    for action, custom_inst in actions:
        resp = client.post(
            "/api/edit/copy-inline",
            json={
                "text": "Our platform is really designed to help you build autonomous workflows very fast and remediate manual bottlenecks across every sprint.",
                "action": action,
                "custom_instruction": custom_inst,
                "field_type": "headline",
            },
        )
        assert resp.status_code == 200
        tweak = resp.json()["tweak"]
        assert tweak["model"] == "gemini-3.5-flash-lite"
        assert tweak["action"] == action
        assert tweak["latency_ms"] < 300.0
        assert tweak["guardrails_verified"] is True
        assert len(tweak["tweaked_text"].split()) <= 12
        assert len(tweak["alternatives"]) >= 1
        if action == "add_metric_callout":
            assert tweak["metric_badge"] is not None

    # Also test Mustermann CNC industrial metric inference with `gemini-4-hydrogen`
    ind_resp = client.post(
        f"/api/edit/copy-inline?brand_path={ONBOARDING_EXAMPLE_BRAND_PATH}",
        json={
            "text": "Turned and milled series parts manufactured to your CAD drawings",
            "action": "add_metric_callout",
            "field_type": "headline",
            "model_override": "gemini-4-hydrogen",
        },
    )
    assert ind_resp.status_code == 200
    ind_tweak = ind_resp.json()["tweak"]
    assert ind_tweak["model"] == "gemini-4-hydrogen"
    assert "0.01 mm" in (ind_tweak["metric_badge"] or "")


def test_phase2_edition_d_veo3_genie4_motion_and_live_voice() -> None:
    """Verify Edition D: Veo 3 & Genie 4 motion generation and Gemini Omni 1.2 Live Voice Advisor turn."""
    client = TestClient(app)

    # 1. Veo 3 rotating merch reel
    veo_resp = client.post(
        "/api/generate/motion",
        json={
            "prompt": "5-second rotating studio product reel of Acme Corp embroidered dark slate hoodie",
            "motion_mode": "merch_product_reel",
            "duration_seconds": 5,
            "aspect_ratio": "16:9",
        },
    )
    assert veo_resp.status_code == 200
    veo_data = veo_resp.json()["motion"]
    assert veo_data["model"] == "veo-3.0-generate-001"
    assert veo_data["motion_mode"] == "merch_product_reel"
    assert Path(veo_data["motion_asset_path"]).exists()
    assert Path(veo_data["player_html_path"]).exists()

    # 2. Genie 4 interactive 3D world stage simulation
    genie_resp = client.post(
        "/api/generate/motion",
        json={
            "prompt": "Interactive 3D keynote showroom stage with floating holographic product telemetry",
            "motion_mode": "genie_4_world_stage",
            "duration_seconds": 6,
            "use_genie_world": True,
        },
    )
    assert genie_resp.status_code == 200
    genie_data = genie_resp.json()["motion"]
    assert genie_data["model"] == "genie-4"
    assert Path(genie_data["motion_asset_path"]).exists()

    # 3. Gemini Omni 1.2 Flash / Native Audio Live Voice Advisor turn
    voice_resp = client.post(
        "/api/live/voice-turn",
        json={
            "user_transcript": "How is our color contrast on light slides, and what do you recommend?",
            "voice_name": "Puck",
            "slide_id": "slide-2",
        },
    )
    assert voice_resp.status_code == 200
    voice_data = voice_resp.json()["voice_turn"]
    assert voice_data["model"] == "gemini-omni-1.2-flash"
    assert len(voice_data["assistant_transcript"]) > 20
    assert Path(voice_data["audio_wav_path"]).exists()
    decoded_wav = base64.b64decode(voice_data["audio_base64_wav"])
    assert decoded_wav[:4] == b"RIFF"
    assert len(voice_data["suggested_actions"]) >= 1


def test_sebastian_ciede2000_oklch_math_and_dtcg_token_engine() -> None:
    """Verify exact port of Sebastian's CIEDE2000 (11 Sharma reference pairs), OKLCH math, and DTCG token/rule engine."""
    from src.design_tools.color_math import delta_e_00, delta_e_00_lab, is_neutral

    # 1. All 11 Sharma, Wu & Dalal (2005) reference pairs from `onboarding/scripts/check-color.mjs`
    sharma_pairs = [
        ((50, 2.6772, -79.7751), (50, 0, -82.7485), 2.0425),
        ((50, 3.1571, -77.2803), (50, 0, -82.7485), 2.8615),
        ((50, 2.8361, -74.02), (50, 0, -82.7485), 3.4412),
        ((50, -1.3802, -84.2814), (50, 0, -82.7485), 1.0),
        ((50, 0, 0), (50, -1, 2), 2.3669),
        ((50, 2.5, 0), (50, 0, -2.5), 4.3065),
        ((50, 2.5, 0), (73, 25, -18), 27.1492),
        ((60.2574, -34.0099, 36.2677), (60.4626, -34.1751, 39.4387), 1.2644),
        ((63.0109, -31.0961, -5.8663), (62.8187, -29.7946, -4.0864), 1.263),
        ((90.8027, -2.0831, 1.441), (91.1528, -1.6435, 0.0447), 1.4441),
        ((2.0776, 0.0795, -1.135), (0.9033, -0.0636, -0.5514), 0.9082),
    ]
    for lab_a, lab_b, expected in sharma_pairs:
        got = delta_e_00_lab(lab_a, lab_b)
        assert abs(got - expected) < 0.0001, f"Expected {expected}, got {got}"

    # 2. Verify Mustermann Signal Blue (#0050D8) vs drifted Offer Blue (#2F6BFF) is ~10.42 ΔE00
    assert round(delta_e_00("#0050D8", "#2F6BFF"), 1) == 10.4
    assert is_neutral("#1F2933") is True
    assert is_neutral("#5B6672") is True
    assert is_neutral("#FFB000") is False
    assert is_neutral("#0050D8") is False

    # 3. Verify GET /api/brand/sebastian-tokens and POST /api/brand/check-rules
    client = TestClient(app)
    tok_resp = client.get("/api/brand/sebastian-tokens")
    assert tok_resp.status_code == 200
    bundle = tok_resp.json()["token_bundle"]
    assert bundle["brand_id"] == "mustermann-prazisionstechnik"
    assert bundle["tokens_by_path"]["color.primary"]["value"] == "#0050D8"
    assert bundle["tokens_by_path"]["color.primary"]["name"] == "Signal Blue"
    assert bundle["tokens_by_path"]["color.accent"]["value"] == "#FFB000"
    assert bundle["tokens_by_path"]["font.heading"]["value"] == "Helvetica Neue"
    assert "#0000EE" in bundle["accident_tokens_isolated"]
    assert bundle["rule_evaluation"]["passed"] is True

    # 4. Verify `check_spec` catches rejected color (#2F6BFF), accident color (#0000EE), and rejected font (Arial)
    fail_check = client.post(
        "/api/brand/check-rules",
        json={
            "candidate_colors": ["#2F6BFF", "#0000EE"],
            "candidate_fonts": ["Arial"],
        },
    )
    assert fail_check.status_code == 200
    eval_data = fail_check.json()["rule_evaluation"]
    assert eval_data["passed"] is False
    assert eval_data["blocking_failures"] >= 2


def test_skills_registry_tool_trace_and_planned_documents() -> None:
    """Verify deterministic Design Skills registry, tool-call trace on decks, and `document_plan` A4 generator."""
    client = TestClient(app)

    # 1. Verify GET /api/skills returns our 3 deterministic skills & 7 slide archetype blueprints
    skills_resp = client.get("/api/skills")
    assert skills_resp.status_code == 200
    skills_data = skills_resp.json()
    assert skills_data["total_skills"] >= 3
    assert "sebastian-design-tokens" in skills_data["skills"]
    assert "slide-archetype-system" in skills_data["skills"]
    assert "business-document-templates" in skills_data["skills"]
    assert len(skills_data["slide_archetype_blueprints"]) >= 12

    # 2. Verify presentation generation populates `tool_calls`, `sebastian_tokens_summary`, and per-slide `token_bindings`
    gen_resp = client.post(
        "/api/generate/presentation",
        json={
            "prompt": "Precision CNC turning and milling capabilities for machine builders",
            "slide_count": 5,
            "enable_nano_banana": False,
        },
    )
    assert gen_resp.status_code == 200
    deck_data = gen_resp.json()["deck"]
    assert len(deck_data["tool_calls"]) >= 6
    assert deck_data["sebastian_tokens_summary"]["color.primary"] == "#0050D8"
    first_slide = deck_data["slides"][0]
    assert first_slide["skill_blueprint"] == "slide-archetype-system:hero_title"
    assert "color.primary" in first_slide["token_bindings"]["surface_token"]
    assert "font.heading" in first_slide["token_bindings"]["heading_font_token"]

    # 3. Verify POST /api/generate/document renders tokenized A4 documents from Sebastian's `document_plan`
    for doc_type in ("offer", "datasheet", "delivery-note", "quality-plan"):
        doc_resp = client.post(
            "/api/generate/document",
            json={
                "doc_type": doc_type,
                "custom_focus": "250x Drive Shaft 42CrMo4 & Bearing Housing EN AW-6082",
            },
        )
        assert doc_resp.status_code == 200
        doc_payload = doc_resp.json()["document"]
        assert doc_payload["doc_type"] == doc_type
        assert doc_payload["model_used"] == "gemini-4-hydrogen"
        assert doc_payload["skill_used"] == "business-document-templates"
        assert doc_payload["rule_check_passed"] is True
        assert doc_payload["tokens_bound"]["color.primary"] == "#0050D8"
        html_path = Path(doc_payload["html_path"])
        assert html_path.exists()
        html_text = html_path.read_text(encoding="utf-8")
        assert "--token-color-primary: #0050D8;" in html_text
        assert "--token-color-accent: #FFB000;" in html_text
        assert "#2F6BFF" not in html_text


def test_dynamic_new_brand_from_json_zero_ai_slop(tmp_path: Path) -> None:
    """Verify loading a completely new brand from JSON produces an authentic, zero-AI-slop Brand Kit, Deck & Document."""
    import json

    from src.agents.graph import run_presentation_workflow
    from src.design_tools.design_md import lint_artifact_against_design_md
    from src.design_tools.kit_builder import build_brand_design_kit
    from src.models.brand import BrandMaster
    from src.renderers.document_templates import render_planned_document

    # A brand-new Swiss structural engineering & architecture studio loaded from JSON (mimicking Sebastian's onboarding export)
    new_brand_json = {
        "brand_id": "kessler-tragwerk-eth",
        "source_url": "https://kessler-tragwerk.ch",
        "updated_at": "2026-11-28T16:00:00Z",
        "identity": {
            "name": "Kessler Tragwerksplanung",
            "tagline": None,
            "mission": None,
            "target_audience": None,
            "tone_of_voice": ["precise", "architectural", "restrained"],
            "keywords": ["Timber-concrete composite bridges", "SIA 260 structural calculations", "Seismic retrofitting"],
        },
        "visuals": {
            "colors": {
                "primary": "#7A1C1C",
                "secondary": None,
                "accent": "#C87D20",
                "background": "#FAF8F5",
                "surface": None,
                "text_primary": "#1C1917",
                "text_secondary": "#57534E",
            },
            "typography": {
                "heading_font": "Helvetica Neue",
                "body_font": "Georgia",
                "mono_font": None,
                "scale": {"h1": "28pt", "h2": None, "body": "10pt"},
            },
            "assets": {},
            "layout_preferences": {"border_radius": None, "style_archetype": None, "density": None},
        },
        "learned_preferences": {
            "presentation_rules": [
                "Use #7A1C1C (Oxblood) for headings, the logo mark and table headers.",
                "Ochre (#C87D20) marks at most one notice per page.",
            ],
            "visual_edit_rules": [],
        },
        "onboarding": {
            "summary": "Kessler Tragwerksplanung engineers timber-concrete composite bridges and SIA 260 structural calculations for public infrastructure clients.",
            "sector": {
                "sector": "Professional and business services",
                "family": "Architecture and engineering",
                "category": "Structural engineering office",
                "confidence": 0.94,
            },
            "document_plan": [
                {"id": "offer", "label": "Fee Offer / Honorarangebot", "has_example": True},
                {"id": "presentation", "label": "Competition Jury Presentation", "has_example": False},
            ],
            "field_status": {
                "visuals.colors.primary": "confirmed",
                "visuals.colors.secondary": "not_found",
                "visuals.colors.surface": "not_found",
                "visuals.layout_preferences": "not_found",
                "visuals.typography.scale.h2": "not_found",
            },
            "avoid": {"colors": ["#FF0000"], "fonts": ["Comic Sans MS"]},
            "rule_set_version": 1,
        },
    }

    brand_file = tmp_path / "kessler_master_brand.json"
    brand_file.write_text(json.dumps(new_brand_json, indent=2), encoding="utf-8")

    brand = BrandMaster.model_validate_json(brand_file.read_text(encoding="utf-8"))
    # Verify dynamic OKLCH derivation & Swiss defaults
    assert brand.visuals.layout_preferences.border_radius == "0px"
    assert brand.visuals.layout_preferences.style_archetype == "swiss-editorial-specimen"
    assert brand.visuals.colors.secondary != "#003A9B"  # Derived along Oxblood #7A1C1C hue, not Mustermann blue!
    assert "timber-concrete composite bridges" in brand.identity.tagline.lower()

    # 1. Build Brand Kit for the new brand and verify zero Mustermann leakage and zero AI-slop
    kit = build_brand_design_kit(brand, output_dir=tmp_path / "brand_kits")
    workbench_html = Path(kit["workbench_html_path"]).read_text(encoding="utf-8")
    assert "Kessler Tragwerksplanung" in workbench_html
    assert "#7A1C1C" in workbench_html
    assert "linear-gradient(" not in workbench_html
    assert "#0B1120" not in workbench_html
    assert "42CrMo4" not in workbench_html  # No hardcoded Mustermann CNC strings!

    # 2. Run Presentation Workflow for the new brand
    state = run_presentation_workflow(
        prompt="Create a 5-slide structural engineering & bridge design overview",
        brand_path=str(brand_file),
        slide_count=5,
        enable_nano_banana=True,
        output_dir=str(tmp_path / "outputs"),
    )
    deck_html = Path(state["rendered_artifacts"]["html_path"]).read_text(encoding="utf-8")
    assert state["critique"].passed is True
    assert state["artifact_lint"]["passed"] is True
    assert "linear-gradient(" not in deck_html
    assert "border-radius: 999px" not in deck_html
    assert "--brand-primary: #7A1C1C;" in deck_html

    # 3. Verify Anti-AI-Slop Linter catches gradients and 999px pills if injected
    slop_lint = lint_artifact_against_design_md(
        brand=brand,
        deck=state["deck"],
        html_content=deck_html + "\n<style>.bad { background: linear-gradient(#000, #fff); border-radius: 999px; }</style>",
    )
    assert slop_lint.passed is False
    slop_codes = {i.code for i in slop_lint.issues}
    assert "AI_SLOP_GRADIENT" in slop_codes
    assert "AI_SLOP_PILL_BADGE" in slop_codes

    # 4. Generate A4 Offer Document for the new brand
    doc = render_planned_document(brand=brand, doc_type="offer", output_dir=tmp_path / "docs")
    doc_html = Path(doc.html_path).read_text(encoding="utf-8")
    assert doc.rule_check_passed is True
    assert "Kessler Tragwerksplanung" in doc_html
    assert "42CrMo4" not in doc_html


def test_telli_gold_standard_brand_and_editorial_deck(tmp_path: Path) -> None:
    """Verify gold-standard telli master_brand.json compiles and renders a 12-slide editorial-modern deck at 100/100."""
    from src.agents.graph import run_presentation_workflow
    from src.models.brand import BrandMaster

    telli_path = Path(__file__).resolve().parents[1] / "data" / "telli_master_brand.json"
    assert telli_path.exists()

    brand = BrandMaster.model_validate_json(telli_path.read_text(encoding="utf-8"))
    assert brand.brand_id == "telli"
    assert brand.visuals.layout_preferences.style_archetype == "editorial-modern"
    assert brand.visuals.typography.heading_font == "ABC Diatype"
    assert brand.visuals.typography.editorial_font == "Tiempos Text"
    assert brand.onboarding is not None and len(brand.onboarding.palette) == 16

    css_vars = brand.to_css_variables()
    assert css_vars["--brand-primary"] == "#004FE1"
    assert css_vars["--brand-canvas"] == "#F1EFE9"
    assert css_vars["--brand-text-primary"] == "#252525"
    assert "Arial" not in css_vars["--brand-font-body"]
    assert "Tiempos Text" in css_vars["--brand-font-editorial"]

    state = run_presentation_workflow(
        prompt="Enterprise overview & sales deck for telli AI voice agents for European B2C companies",
        brand_path=str(telli_path),
        slide_count=12,
        enable_nano_banana=True,
        output_dir=str(tmp_path / "outputs"),
    )
    deck = state["deck"]
    assert len(deck.slides) == 12
    assert state["critique"].passed is True
    assert state["critique"].score == 100
    assert state["artifact_lint"]["passed"] is True
    assert state["artifact_lint"]["score"] == 100

    deck_html = Path(state["rendered_artifacts"]["html_path"]).read_text(encoding="utf-8")
    assert "editorial-deck-body" in deck_html
    assert "#000000" not in deck_html.lower()
    assert "Delivery EXW" not in deck_html
    assert "linear-gradient(" not in deck_html
    assert "border-radius: 999px" not in deck_html
    for expected_arch in (
        "archetype-hero_title",
        "archetype-dark_pillars",
        "archetype-social_proof_metrics",
        "archetype-kpi_feature_split",
        "archetype-process_timeline",
        "archetype-bento_grid",
        "archetype-closing_cta",
    ):
        assert expected_arch in deck_html


def test_presentation_layout_json_tokens_and_html_consistency(tmp_path: Path) -> None:
    """Verify slide spacing, chrome, typography & card proportions live in JSON and drive HTML + DESIGN.md with zero drift."""
    from src.agents.graph import run_presentation_workflow
    from src.design_tools.design_md import (
        compile_design_md,
        diff_design_md,
        lint_artifact_against_design_md,
    )
    from src.design_tools.slide_layout_extractor import (
        REQUIRED_SLIDE_LAYOUT_CSS_VARS,
        audit_deck_layout_consistency,
    )
    from src.models.brand import BrandMaster
    from src.renderers.html_deck import render_deck_to_html

    telli_path = Path(__file__).resolve().parents[1] / "data" / "telli_master_brand.json"
    brand = BrandMaster.model_validate_json(telli_path.read_text(encoding="utf-8"))

    sp = brand.visuals.spatial_and_surface
    assert sp is not None and sp.presentation_layout is not None
    pl = sp.presentation_layout
    assert pl.provenance == "measured"
    assert pl.source_reference == "telli-candidate-guide.pdf"
    assert pl.measured_pages == 13
    assert pl.canvas.padding_top == "60px"
    assert pl.canvas.padding_left == "72px"
    assert pl.chrome.logo_height == "38px"
    assert pl.typography.eyebrow_size == "19.5px"
    assert pl.typography.headline_size == "54px"
    assert pl.archetypes.cover.right_column_width == "442px"
    assert pl.archetypes.three_column_grid.card_height == "308px"
    assert pl.archetypes.process_timeline.card_height == "348px"
    assert pl.archetypes.bento_grid.tile_height == "200px"

    css_vars = brand.to_css_variables()
    for var_name in REQUIRED_SLIDE_LAYOUT_CSS_VARS:
        assert var_name in css_vars

    state = run_presentation_workflow(
        prompt="Enterprise overview & sales deck for telli AI voice agents for European B2C companies",
        brand_path=str(telli_path),
        slide_count=12,
        enable_nano_banana=False,
        output_dir=str(tmp_path / "outputs"),
    )
    deck = state["deck"]
    deck_html = Path(state["rendered_artifacts"]["html_path"]).read_text(encoding="utf-8")

    audit = audit_deck_layout_consistency(brand, deck_html)
    assert audit["passed"] is True, f"Layout audit failed: {audit}"

    # Mutating spacing tokens in JSON must propagate directly to CSS vars, rendered HTML, and DESIGN.md diff
    md_before = compile_design_md(brand)
    mutated = brand.model_copy(deep=True)
    assert mutated.visuals.spatial_and_surface and mutated.visuals.spatial_and_surface.presentation_layout
    mutated.visuals.spatial_and_surface.presentation_layout.canvas.padding_left = "88px"
    mutated.visuals.spatial_and_surface.presentation_layout.typography.headline_size = "58px"
    mutated.visuals.spatial_and_surface.presentation_layout.archetypes.three_column_grid.card_height = "330px"
    mutated.visuals.spatial_and_surface.presentation_layout.archetypes.bento_grid.grid_gap = "28px"

    mutated_html = render_deck_to_html(deck, mutated)
    assert "--slide-padding: 60px 72px 70px 88px;" in mutated_html
    assert "--slide-headline-size: 58px;" in mutated_html
    assert "--slide-3col-card-h: 330px;" in mutated_html
    assert "--slide-bento-gap: 28px;" in mutated_html
    assert audit_deck_layout_consistency(mutated, mutated_html)["passed"] is True

    # Linter must catch layout drift when HTML tokens disagree with master_brand.json
    drift_lint = lint_artifact_against_design_md(
        brand=mutated,
        deck=deck,
        html_content=deck_html,
    )
    assert drift_lint.passed is False
    assert "LAYOUT_TOKEN_DRIFT" in {i.code for i in drift_lint.issues}

    md_after = compile_design_md(mutated)
    diff = diff_design_md(md_before, md_after, previous_brand=brand, current_brand=mutated)
    assert diff.has_changes is True
    changed_paths = {tc.path for tc in diff.token_changes}
    assert any("presentation_layout" in p or "spacing" in p for p in changed_paths)


def test_extract_presentation_layout_from_geometry_roundtrip(tmp_path: Path) -> None:
    """Verify arbitrary uploaded reference-slide geometry extracts cleanly into master_brand.json and renders consistently."""
    from src.design_tools.design_md import lint_artifact_against_design_md
    from src.design_tools.slide_layout_extractor import (
        apply_presentation_layout_to_brand,
        audit_deck_layout_consistency,
        extract_presentation_layout_from_geometry,
    )
    from src.models.brand import BrandMaster
    from src.models.presentation import Slide, SlideCard, SlideDeck
    from src.renderers.html_deck import render_deck_to_html

    synthetic_pages = [
        {
            "page": 1,
            "media_w": 1440.0,
            "media_h": 810.0,
            "lines": [
                {"left": 960.0, "top": 180.0, "right": 1200.0, "bottom": 202.0, "font_px_1440": 18.0, "color": "#6E6E6E", "text": "OVERVIEW"},
                {"left": 960.0, "top": 218.0, "right": 1380.0, "bottom": 282.0, "font_px_1440": 56.0, "color": "#252525", "text": "Brand Headline"},
                {"left": 960.0, "top": 480.0, "right": 1340.0, "bottom": 510.0, "font_px_1440": 26.0, "color": "#252525", "text": "Editorial lead subtitle"},
            ],
        },
        {
            "page": 2,
            "media_w": 1440.0,
            "media_h": 810.0,
            "lines": [
                {"left": 80.0, "top": 152.0, "right": 220.0, "bottom": 176.0, "font_px_1440": 20.0, "color": "#6E6E6E", "text": "CAPABILITIES"},
                {"left": 80.0, "top": 194.0, "right": 900.0, "bottom": 256.0, "font_px_1440": 52.0, "color": "#252525", "text": "Three measured pillars"},
                {"left": 80.0, "top": 668.0, "right": 420.0, "bottom": 740.0, "font_px_1440": 18.0, "color": "#3D3D3D", "text": "Footnote caption"},
            ],
        },
        {
            "page": 3,
            "media_w": 1440.0,
            "media_h": 810.0,
            "lines": [
                {"left": 120.0, "top": 240.0, "right": 520.0, "bottom": 288.0, "font_px_1440": 40.0, "color": "#252525", "text": "Get in touch."},
                {"left": 120.0, "top": 380.0, "right": 440.0, "bottom": 404.0, "font_px_1440": 19.0, "color": "#252525", "text": "hello@acme-studio.eu"},
            ],
        },
    ]
    synthetic_boxes = {
        2: {
            "bg_hex": "#F1EFE9",
            "white_cards": [
                {"left": 80.0, "top": 320.0, "right": 486.0, "bottom": 640.0, "width": 406.0, "height": 320.0},
                {"left": 516.0, "top": 320.0, "right": 922.0, "bottom": 640.0, "width": 406.0, "height": 320.0},
                {"left": 952.0, "top": 320.0, "right": 1360.0, "bottom": 640.0, "width": 408.0, "height": 320.0},
            ],
            "dark_cards": [],
        }
    }
    layout = extract_presentation_layout_from_geometry(
        pages=synthetic_pages,
        source_name="acme-deck.pdf",
        card_boxes=synthetic_boxes,
        logo_metrics={"content": {"left": 80.0, "top": 56.0, "bottom": 96.0, "height": 40.0}},
    )
    assert layout.provenance == "measured"
    assert layout.canvas.padding_left == "80px"
    assert layout.canvas.padding_top == "56px"
    assert layout.chrome.logo_height == "40px"
    assert layout.chrome.topbar_margin_bottom == "56px"
    assert layout.archetypes.cover.right_column_width == "480px"
    assert layout.archetypes.three_column_grid.card_height == "320px"
    assert layout.archetypes.three_column_grid.grid_gap == "30px"

    brand = BrandMaster.model_validate(
        {
            "brand_id": "acme-studio",
            "source_url": "https://acme-studio.eu",
            "identity": {"name": "Acme Studio", "tagline": "Calm enterprise systems."},
            "visuals": {
                "colors": {
                    "primary": "#004FE1",
                    "secondary": "#2C72F5",
                    "accent": "#FF480B",
                    "background": "#FCFAF5",
                    "surface": "#FFFFFF",
                    "text_primary": "#252525",
                    "text_secondary": "#6E6E6E",
                },
                "layout_preferences": {
                    "border_radius": "18px",
                    "style_archetype": "editorial-modern",
                    "density": "spacious",
                },
            },
        }
    )
    enriched = apply_presentation_layout_to_brand(brand, layout)
    # Round-trip through JSON serialization
    json_path = tmp_path / "acme_master_brand.json"
    json_path.write_text(enriched.model_dump_json(indent=2), encoding="utf-8")
    reloaded = BrandMaster.model_validate_json(json_path.read_text(encoding="utf-8"))

    deck = SlideDeck(
        deck_id="deck-acme-test",
        brand_id=reloaded.brand_id,
        title="Acme Studio Overview",
        slides=[
            Slide(slide_id="slide-1", layout_type="hero_title", theme_variant="dark", headline="Calm enterprise systems."),
            Slide(
                slide_id="slide-2",
                layout_type="three_column_grid",
                theme_variant="light",
                eyebrow="CAPABILITIES",
                headline="Three measured pillars",
                cards=[
                    SlideCard(title="One", bullets=["Consistent margins"]),
                    SlideCard(title="Two", bullets=["Consistent card height"]),
                    SlideCard(title="Three", bullets=["Consistent typography"]),
                ],
            ),
            Slide(slide_id="slide-3", layout_type="closing_cta", theme_variant="dark", headline="Get in touch."),
        ],
    )
    html_out = render_deck_to_html(deck, reloaded)
    assert audit_deck_layout_consistency(reloaded, html_out)["passed"] is True
    assert lint_artifact_against_design_md(brand=reloaded, deck=deck, html_content=html_out).passed is True




