"""End-to-end tests for Sections 1 & 2: Brand Governance, Market Appeal Critic & Omnichannel Artifacts.

Verifies:
1. `brand_store.load_brand` direct ingestion of Sebastian's raw `markedown.onboarding/v0.1` outputs
   (`example-output.json`, `telli`, `zalando`, `deutsche-bahn`).
2. 4-Gate Brand Compliance Firewall (`POST /api/brand/firewall-audit`).
3. Structured 5-pillar Brand Audit & Copilot-ready `stage_edit` patch flow
   (`POST /api/brand/audit`, `POST /api/brand/audit/apply-patch`).
4. Closed-loop Feedback Signal -> `learned_preferences` + `DESIGN.md` diff + Qontext sync
   (`POST /api/brand/feedback-signal`).
5. Lean Market Appeal Critic (`POST /api/critic/market-appeal`) in both honest deterministic fallback
   mode and mocked live Gemini structured-output mode.
6. Brand-aware Omnichannel Artifact Generators (`POST /api/generate/collateral`,
   `POST /api/generate/landing-page`, `POST /api/generate/merch-lookbook`) across real brands.
"""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.agents.nodes import market_appeal_critic as mac_mod
from src.agents.nodes.market_appeal_critic import (
    AppealDimensionScores,
    BuyerPersonaProfile,
    MarketAppealLLMOutput,
    PersonaAppealVerdict,
)
from src.api.server import app
from src.context.brand_store import (
    ONBOARDING_EXAMPLE_BRAND_PATH,
    ONBOARDING_EXAMPLE_PROFILE_PATH,
    REPO_ROOT,
    load_brand,
)
from src.generators import omnichannel_artifacts as omni_mod
from src.models.presentation import Slide, SlideDeck

client = TestClient(app)

TELLI_BRAND_PATH = REPO_ROOT / "onboarding" / "local-examples" / "telli" / "output" / "master_brand.json"
TELLI_RAW_PATH = REPO_ROOT / "onboarding" / "local-examples" / "telli" / "output" / "brand-file.json"
ZALANDO_BRAND_PATH = REPO_ROOT / "onboarding" / "local-examples" / "zalando" / "output" / "master_brand.json"
ZALANDO_RAW_PATH = REPO_ROOT / "onboarding" / "local-examples" / "zalando" / "output" / "brand-file.json"
DB_BRAND_PATH = REPO_ROOT / "onboarding" / "local-examples" / "deutsche-bahn" / "output" / "master_brand.json"
DB_RAW_PATH = REPO_ROOT / "onboarding" / "local-examples" / "deutsche-bahn" / "output" / "brand-file.json"


def test_load_brand_raw_onboarding_profiles() -> None:
    """Verify `load_brand` directly ingests Sebastian's raw `example-output.json` and v2 `brand-file.json` files."""
    mustermann = load_brand(ONBOARDING_EXAMPLE_PROFILE_PATH)
    assert mustermann.brand_id == "mustermann-prazisionstechnik"
    assert mustermann.visuals.colors.primary == "#0050D8"
    assert mustermann.visuals.colors.accent == "#FFB000"
    assert mustermann.visuals.typography.heading_font == "Helvetica Neue"
    assert mustermann.onboarding is not None
    assert "#2F6BFF" in mustermann.onboarding.avoid.colors
    assert "Arial" in mustermann.onboarding.avoid.fonts
    assert len(mustermann.onboarding.document_plan) >= 4

    for raw_path, expected_slug in (
        (TELLI_RAW_PATH, "telli"),
        (ZALANDO_RAW_PATH, "zalando"),
        (DB_RAW_PATH, "deutsche-bahn"),
    ):
        if not raw_path.exists():
            continue
        b = load_brand(raw_path)
        assert b.brand_id == expected_slug
        assert b.visuals.colors.primary.startswith("#")
        assert b.onboarding is not None
        assert len(b.onboarding.sources) >= 1


def test_compliance_firewall_rejects_and_approves() -> None:
    """Verify 4-Gate Compliance Firewall blocks avoided/drifted tokens, bad fonts, clichés, and bad contrast."""
    fail_resp = client.post(
        "/api/brand/firewall-audit",
        json={
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "vendor_name": "External Print Agency",
            "asset_name": "Trade_Show_Sheet.pdf",
            "asset_type": "datasheet",
            "submitted_colors": ["#2F6BFF", "#00CC44"],
            "submitted_fonts": ["Arial", "Comic Sans MS"],
            "submitted_headlines": ["Unlock world-class synergy for your factory!"],
            "submitted_color_pairs": [["#E2E8F0", "#FFFFFF"]],
        },
    )
    assert fail_resp.status_code == 200
    data = fail_resp.json()
    assert data["passed"] is False
    assert data["blocking_count"] >= 4
    codes = {r["code"] for r in data["redlines"]}
    assert "REJECTED_AVOID_COLOR_USED" in codes
    assert "COLOR_DRIFT_EXCEEDS_DE00_TOLERANCE" in codes
    assert "REJECTED_AVOID_FONT_USED" in codes
    assert "BANNED_PHRASE_OR_CLICHE" in codes
    assert "WCAG_AA_CONTRAST_FAILURE" in codes
    assert data["token_replacement_map"]["#2F6BFF"] == "#0050D8"
    assert data["certificate"]["status"] == "REJECTED_REQUIRES_REDLINES"

    pass_resp = client.post(
        "/api/brand/firewall-audit",
        json={
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "vendor_name": "Internal Studio",
            "asset_name": "Approved_Offer.pdf",
            "asset_type": "offer",
            "submitted_colors": ["#0050D8", "#FFB000", "#1F2933", "#FFFFFF"],
            "submitted_fonts": ["Helvetica Neue", "Georgia"],
            "submitted_headlines": ["Precision CNC parts held to ± 0.01 mm"],
            "submitted_color_pairs": [["#1F2933", "#FFFFFF"], ["#FFFFFF", "#0050D8"]],
        },
    )
    assert pass_resp.status_code == 200
    ok = pass_resp.json()
    assert ok["passed"] is True
    assert ok["blocking_count"] == 0
    assert ok["compliance_score"] == 100
    assert ok["certificate"]["status"] == "APPROVED_FOR_PRODUCTION"


def test_brand_audit_and_apply_patch_workflow(tmp_path: Path) -> None:
    """Verify 5-pillar audit, Ivan Copilot `stage_edit` action shape, and safe patch persistence."""
    brand_copy = tmp_path / "master_brand.json"
    shutil.copy(ONBOARDING_EXAMPLE_BRAND_PATH, brand_copy)

    audit_resp = client.post("/api/brand/audit", json={"brand_path": str(brand_copy)})
    assert audit_resp.status_code == 200
    audit = audit_resp.json()
    assert 0 <= audit["overall_score"] <= 100
    assert len(audit["pillars"]) == 5
    assert audit["maturity_tier"] in {"seed", "calibrated", "production"}
    assert len(audit["proposed_patches"]) >= 1

    # Verify Copilot `stage_edit` contract (`from` alias preserved)
    first_patch = audit["proposed_patches"][0]
    assert first_patch["copilot_action"]["type"] == "stage_edit"
    assert "from" in first_patch["copilot_action"]
    assert "to" in first_patch["copilot_action"]

    apply_resp = client.post(
        "/api/brand/audit/apply-patch",
        json={
            "brand_path": str(brand_copy),
            "patch_id": first_patch["patch_id"],
            "brand_patch": first_patch["brand_patch"],
            "sync_qontext": True,
        },
    )
    assert apply_resp.status_code == 200
    applied = apply_resp.json()
    assert applied["status"] == "applied"
    assert "design_md_diff" in applied
    assert applied["qontext"] is not None


def test_closed_loop_feedback_signal(tmp_path: Path) -> None:
    """Verify `/api/brand/feedback-signal` persists rules to `learned_preferences`, diffs DESIGN.md, and syncs Qontext."""
    brand_copy = tmp_path / "master_brand.json"
    shutil.copy(ONBOARDING_EXAMPLE_BRAND_PATH, brand_copy)

    rule = "Always open engineering decks with ISO 9001 tolerance and CMM inspection proof."
    resp = client.post(
        "/api/brand/feedback-signal",
        json={
            "brand_path": str(brand_copy),
            "artifact_id": "deck-demo-01",
            "artifact_type": "presentation",
            "signal_type": "rule_addition",
            "category": "presentation",
            "rule_text": rule,
            "context_note": "Buyer review requested upfront QA proof.",
            "persist_to_brand": True,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "recorded"
    assert data["rule_added"] is True
    assert data["persisted_to_brand"] is True
    assert rule in data["learned_preferences"]["presentation_rules"]
    assert data["design_md_diff"]["has_changes"] is True
    assert data["qontext_sync"] is not None

    reloaded = load_brand(brand_copy)
    assert rule in reloaded.learned_preferences.presentation_rules


def test_market_appeal_critic_fallback_and_live_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify Market Appeal Critic reports honest `deterministic_fallback` offline and `gemini_live` when Gemini responds."""
    sample_deck = SlideDeck(
        deck_id="telli-pitch-v1",
        title="telli Autonomous Voice Agents",
        brand_id="telli",
        narrative_summary="High-conversion AI voice agents for enterprise customer operations.",
        slides=[
            Slide(
                slide_id="slide-1",
                layout_type="hero_title",
                theme_variant="dark",
                headline="Automate customer calls at 99.4% resolution accuracy",
                subheadline="Sub-600ms latency voice agents integrated into your CRM.",
                body_blocks=["24/7 inbound & outbound coverage", "GDPR-compliant EU hosting"],
            ),
            Slide(
                slide_id="slide-2",
                layout_type="closing_cta",
                theme_variant="light",
                headline="Book a 15-minute live telli voice pilot",
                subheadline="Test your real call flows with measurable ROI in 7 days.",
                cta_label="Book a 15-minute live pilot",
                body_blocks=["Schedule pilot walkthrough", "Zero engineering lift required"],
            ),
        ],
    )

    # 1. Offline / deterministic fallback mode
    resp = client.post(
        "/api/critic/market-appeal",
        json={
            "brand_path": str(TELLI_BRAND_PATH),
            "artifact_type": "presentation",
            "artifact_id": "telli-pitch-v1",
            "deck": sample_deck.model_dump(mode="json"),
            "target_goal": "Enterprise CX pilot bookings",
        },
    )
    assert resp.status_code == 200
    fb = resp.json()
    assert fb["evaluation_mode"] == "deterministic_fallback"
    assert fb["model_used"] == "deterministic-heuristic"
    assert fb["overall_appeal_score"] >= 80
    assert fb["passed"] is True
    assert len(fb["personas"]) >= 2

    # 2. Mocked live Gemini path
    fake_llm_output = MarketAppealLLMOutput(
        personas=[
            PersonaAppealVerdict(
                persona=BuyerPersonaProfile(
                    persona_id="vp_cx",
                    role_title="VP of Customer Operations",
                    organization_context="Enterprise B2C service org",
                    primary_kpis=["Resolution rate", "Latency"],
                    key_skepticism="Voice quality on complex escalations",
                ),
                scores=AppealDimensionScores(
                    hook_clarity_3s=92,
                    value_prop_specificity=90,
                    brand_and_buyer_trust=88,
                    cta_friction=91,
                ),
                overall_persona_score=90,
                would_shortlist=True,
                first_3_second_reaction="Clear metric-anchored hook with sub-600ms proof.",
                primary_objection=None,
                strongest_element="Concrete resolution accuracy and low-friction 15-minute pilot CTA.",
            ),
            PersonaAppealVerdict(
                persona=BuyerPersonaProfile(
                    persona_id="sec_lead",
                    role_title="Security & Compliance Lead",
                    organization_context="EU regulated enterprise",
                    primary_kpis=["GDPR", "Auditability"],
                    key_skepticism="Data residency",
                ),
                scores=AppealDimensionScores(
                    hook_clarity_3s=86,
                    value_prop_specificity=84,
                    brand_and_buyer_trust=89,
                    cta_friction=88,
                ),
                overall_persona_score=87,
                would_shortlist=True,
                first_3_second_reaction="GDPR EU hosting immediately lowers compliance friction.",
                primary_objection=None,
                strongest_element="Explicit EU data hosting claim.",
            ),
        ],
        rewrites=[],
        executive_summary="Strong metric-backed hook and low-friction pilot CTA resonate with both CX and security buyers.",
    )

    monkeypatch.setattr(mac_mod, "generate_structured", lambda **_: fake_llm_output)
    live_resp = client.post(
        "/api/critic/market-appeal",
        json={
            "brand_path": str(TELLI_BRAND_PATH),
            "artifact_type": "presentation",
            "artifact_id": "telli-pitch-v1",
            "deck": sample_deck.model_dump(mode="json"),
        },
    )
    assert live_resp.status_code == 200
    live = live_resp.json()
    assert live["evaluation_mode"] == "gemini_live"
    assert live["overall_appeal_score"] >= 85
    assert live["passed"] is True


@pytest.mark.parametrize(
    "brand_path",
    [
        ONBOARDING_EXAMPLE_BRAND_PATH,
        TELLI_BRAND_PATH,
        ZALANDO_BRAND_PATH,
        DB_BRAND_PATH,
    ],
)
def test_omnichannel_artifacts_across_real_brands(
    brand_path: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify A4 Collateral, Landing Page, and Merch Lookbook render cleanly & pass compliance across all real brands."""
    if not brand_path.exists():
        pytest.skip(f"Fixture not found: {brand_path}")

    monkeypatch.setattr(omni_mod, "DEFAULT_OUTPUT_DIR", tmp_path)
    brand = load_brand(brand_path)
    avoid_colors = [c.upper() for c in (brand.onboarding.avoid.colors if brand.onboarding else [])]

    # 1. Sales Collateral (executive_one_pager & competitor_battlecard)
    for subtype in ("executive_one_pager", "competitor_battlecard", "case_study"):
        col_resp = client.post(
            "/api/generate/collateral",
            json={
                "brand_path": str(brand_path),
                "collateral_type": subtype,
                "focus": "Q4 commercial overview",
            },
        )
        assert col_resp.status_code == 200
        col = col_resp.json()
        assert col["compliance"]["passed"] is True
        html_path = Path(col["html_path"])
        assert html_path.exists()
        html_text = html_path.read_text(encoding="utf-8")
        assert brand.identity.name in html_text
        for bad_hex in avoid_colors:
            assert bad_hex not in html_text.upper()

    # 2. Landing Page
    lp_resp = client.post(
        "/api/generate/landing-page",
        json={
            "brand_path": str(brand_path),
            "campaign_goal": "Book a product overview",
        },
    )
    assert lp_resp.status_code == 200
    lp = lp_resp.json()
    assert lp["compliance"]["passed"] is True
    lp_html = Path(lp["html_path"]).read_text(encoding="utf-8")
    assert "brand-lead-form" in lp_html
    assert brand.identity.name in lp_html

    # 3. Merch & Print Spec Lookbook
    merch_resp = client.post(
        "/api/generate/merch-lookbook",
        json={
            "brand_path": str(brand_path),
            "enable_nano_banana": False,
        },
    )
    assert merch_resp.status_code == 200
    merch = merch_resp.json()
    assert merch["compliance"]["passed"] is True
    assert len(merch["metadata"]["items"]) == 4
    assert len(merch["metadata"]["print_swatches"]) >= 3
    merch_html = Path(merch["html_path"]).read_text(encoding="utf-8")
    assert "<svg" in merch_html
    assert "CMYK Process" in merch_html
