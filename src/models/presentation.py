"""Structured Presentation AST & Slide Archetypes (Step 1.3).

Constrains Gemini 4 Argon (Planner) and Gemini 3.1 Flash (Designer & Critic)
to deterministic Pydantic v2 schemas that map directly to brand tokens and
Ivan's interactive UI components.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

SlideLayoutType = Literal[
    "hero_title",
    "problem_statement",
    "split_feature",
    "three_column_grid",
    "quote_spotlight",
    "comparison_table",
    "closing_cta",
]

ALL_SLIDE_LAYOUTS: tuple[SlideLayoutType, ...] = (
    "hero_title",
    "problem_statement",
    "split_feature",
    "three_column_grid",
    "quote_spotlight",
    "comparison_table",
    "closing_cta",
)

ThemeVariant = Literal["light", "dark", "accent"]


class SlideCard(BaseModel):
    """Structured card item for `problem_statement` or `three_column_grid` slides."""

    model_config = ConfigDict(extra="allow")

    title: str = Field(..., description="Short card heading or pillar title")
    body: str = Field(..., description="Concise explanation (1-2 sentences)")
    metric: str | None = Field(
        default=None, description="Optional KPI stat or badge (e.g. '10x', '-64%')"
    )
    icon_hint: str | None = Field(
        default=None, description="Optional semantic icon name (e.g. 'bolt', 'shield', 'chart')"
    )


class ComparisonRow(BaseModel):
    """Structured row for `comparison_table` slides."""

    model_config = ConfigDict(extra="allow")

    dimension: str = Field(..., description="Feature or evaluation dimension")
    brand_value: str = Field(..., description="How this brand delivers on the dimension")
    status_quo_value: str = Field(..., description="Legacy or competitor limitation")


class SlideOutlineItem(BaseModel):
    """Single slide plan produced by `narrative_planner` (Gemini 4 Argon)."""

    model_config = ConfigDict(extra="allow")

    slide_id: str = Field(..., description="Deterministic slide identifier, e.g. 'slide-1'")
    slide_number: int = Field(..., ge=1, description="1-based index of the slide")
    layout_type: SlideLayoutType = Field(..., description="Chosen slide layout archetype")
    theme_variant: ThemeVariant = Field(
        default="light", description="Color theme surface variant ('light', 'dark', or 'accent')"
    )
    narrative_goal: str = Field(
        ..., description="Why this slide exists in the presentation arc"
    )
    headline_draft: str = Field(..., description="Draft punchy headline")
    key_points: list[str] = Field(
        default_factory=list, description="2-4 core points to cover on this slide"
    )
    needs_visual_generation: bool = Field(
        default=False,
        description="Whether Nano Banana 2 should generate/restyle a visual for this slide",
    )


class PresentationOutline(BaseModel):
    """Complete narrative outline produced by `narrative_planner` (Gemini 4 Argon)."""

    model_config = ConfigDict(extra="allow")

    title: str = Field(..., description="Presentation title")
    target_audience: str = Field(..., description="Intended audience for the deck")
    narrative_summary: str = Field(
        ..., description="High-level executive summary of the narrative arc"
    )
    slides: list[SlideOutlineItem] = Field(
        ..., min_length=1, description="Ordered slide-by-slide outline"
    )


class Slide(BaseModel):
    """Fully populated slide AST produced by `slide_designer` (Gemini 3.1 Flash)."""

    model_config = ConfigDict(extra="allow")

    slide_id: str = Field(..., description="Unique slide identifier (e.g. 'slide-1')")
    layout_type: SlideLayoutType = Field(..., description="One of the 7 supported archetypes")
    theme_variant: ThemeVariant = Field(
        default="light", description="Theme surface variant ('light', 'dark', or 'accent')"
    )
    headline: str = Field(..., description="Primary slide headline")
    subheadline: str = Field(default="", description="Supporting subheadline or stat callout")
    body_blocks: list[str] = Field(
        default_factory=list,
        description="Concise bullet points or paragraph blocks (max 4 per slide rule)",
    )
    cards: list[SlideCard] = Field(
        default_factory=list,
        description="Structured cards for `problem_statement` or `three_column_grid`",
    )
    comparison_rows: list[ComparisonRow] = Field(
        default_factory=list,
        description="Comparison rows for `comparison_table` layout",
    )
    quote_author: str | None = Field(
        default=None, description="Attribution name for `quote_spotlight`"
    )
    quote_role: str | None = Field(
        default=None, description="Attribution title/company for `quote_spotlight`"
    )
    cta_label: str | None = Field(
        default=None, description="Primary button CTA text for `closing_cta` or `hero_title`"
    )
    cta_url: str | None = Field(
        default=None, description="Destination URL or contact handle for `closing_cta`"
    )
    visual_prompt: str | None = Field(
        default=None,
        description="Prompt for Nano Banana 2 (`gemini-3.1-flash-image`) to generate/restyle the slide visual",
    )
    image_url: str | None = Field(
        default=None,
        description="Resolved URL or local asset path of the slide visual/mockup",
    )
    speaker_notes: str = Field(
        default="", description="Presenter talking points for this slide"
    )
    brand_rationale: str = Field(
        default="",
        description="Explanation of how this slide's tone, tokens, and layout align with `master_brand.json`",
    )
    skill_blueprint: str = Field(
        default="slide-archetype-system",
        description="Deterministic skill blueprint used to assemble this slide without AI coding",
    )
    token_bindings: dict[str, str] = Field(
        default_factory=dict,
        description="Explicit Sebastian DTCG token bindings (`color.primary`, `font.heading`, etc.) applied via tool call",
    )


class SlideDeck(BaseModel):
    """Complete presentation AST returned to Ivan's dashboard and compiled to HTML."""

    model_config = ConfigDict(extra="allow")

    deck_id: str = Field(..., description="Unique identifier for the generated deck")
    brand_id: str = Field(..., description="Brand slug from `master_brand.json`")
    title: str = Field(..., description="Presentation title")
    user_prompt: str = Field(default="", description="Original user prompt")
    target_audience: str = Field(default="", description="Target audience for this deck")
    narrative_summary: str = Field(default="", description="Executive narrative arc summary")
    created_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        description="ISO-8601 UTC generation timestamp",
    )
    model_routing: dict[str, str] = Field(
        default_factory=lambda: {
            "planner": "gemini-4-argon",
            "designer": "gemini-3.1-flash",
            "visual_editor": "gemini-3.1-flash-image",
            "critic": "gemini-3.1-flash",
        },
        description="Gemini models used across the LangGraph workflow",
    )
    css_variables: dict[str, str] = Field(
        default_factory=dict,
        description="Injected CSS custom properties from `BrandMaster.to_css_variables()`",
    )
    sebastian_tokens_summary: dict[str, str] = Field(
        default_factory=dict,
        description="Resolved Sebastian DTCG tokens (`color.primary`, `color.accent`, `font.heading`, etc.) bound to this deck",
    )
    tool_calls: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Audit trail of deterministic skill & token tool calls executed to build this deck",
    )
    slides: list[Slide] = Field(..., min_length=1, description="Ordered list of slides")


class SlideViolation(BaseModel):
    """Specific brand or layout issue identified on a slide by `brand_critic`."""

    model_config = ConfigDict(extra="allow")

    slide_id: str = Field(..., description="ID of the offending slide")
    category: Literal["tone_of_voice", "overcrowding", "visual_variety", "brand_rules"] = Field(
        ..., description="Category of brand violation"
    )
    issue: str = Field(..., description="Description of the issue")
    fix_instruction: str = Field(
        ..., description="Concrete revision instruction for `slide_designer`"
    )


class BrandCritique(BaseModel):
    """Structured evaluation output from `brand_critic` (Gemini 3.1 Flash)."""

    model_config = ConfigDict(extra="allow")

    score: int = Field(..., ge=0, le=100, description="Overall brand consistency score (0-100)")
    passed: bool = Field(
        ..., description="True when score >= 85 and no critical violations remain"
    )
    tone_feedback: str = Field(default="", description="Assessment of copy against tone_of_voice")
    density_feedback: str = Field(default="", description="Assessment of slide overcrowding")
    variety_feedback: str = Field(
        default="", description="Assessment of layout and theme variety across slides"
    )
    violations: list[SlideViolation] = Field(
        default_factory=list, description="Targeted slide revision instructions"
    )
