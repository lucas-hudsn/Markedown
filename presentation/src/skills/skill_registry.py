"""Deterministic Skill Registry & Loader (`src/skills/skill_registry.py`).

Loads project-level `SKILL.md` specifications from `skills/*/SKILL.md` so that
Markedown's design token compiler, slide designer, visual editor, and document
generators rely on deterministic, human-authored skills and tool contracts
rather than AI improvisation or raw code generation.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

PROJECT_ROOT = Path(__file__).resolve().parents[2]
SKILLS_DIR = PROJECT_ROOT / "skills"


class SkillDefinition(BaseModel):
    """Parsed representation of a project `SKILL.md` specification."""

    skill_id: str
    name: str
    description: str
    path: str
    headings: list[str] = Field(default_factory=list)
    rules: list[str] = Field(default_factory=list)
    content: str


class ArchetypeSlotBlueprint(BaseModel):
    """Deterministic slot and token-binding contract defined by `slide-archetype-system`."""

    archetype_id: str
    default_theme: str
    surface_token: str
    heading_color_token: str
    body_color_token: str
    accent_token: str
    heading_font_token: str
    body_font_token: str
    mono_font_token: str
    max_headline_words: int = 12
    max_bullets: int = 4
    max_bullet_words: int = 22
    requires_cards: bool = False
    requires_comparison_rows: bool = False
    requires_diagram_blueprint: bool = False
    default_diagram_blueprint: str | None = None


SLIDE_ARCHETYPE_BLUEPRINTS: dict[str, ArchetypeSlotBlueprint] = {
    "hero_title": ArchetypeSlotBlueprint(
        archetype_id="hero_title",
        default_theme="dark",
        surface_token="color.primary",
        heading_color_token="color.background",
        body_color_token="color.background",
        accent_token="color.accent",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        max_headline_words=10,
        max_bullets=3,
        requires_diagram_blueprint=True,
        default_diagram_blueprint="cad_Overview_blueprint",
    ),
    "problem_statement": ArchetypeSlotBlueprint(
        archetype_id="problem_statement",
        default_theme="light",
        surface_token="color.background",
        heading_color_token="color.primary",
        body_color_token="color.text",
        accent_token="color.accent",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        requires_cards=True,
    ),
    "split_feature": ArchetypeSlotBlueprint(
        archetype_id="split_feature",
        default_theme="dark",
        surface_token="color.primary",
        heading_color_token="color.background",
        body_color_token="color.background",
        accent_token="color.accent",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        requires_diagram_blueprint=True,
        default_diagram_blueprint="cad_cross_section_blueprint",
    ),
    "three_column_grid": ArchetypeSlotBlueprint(
        archetype_id="three_column_grid",
        default_theme="light",
        surface_token="color.background",
        heading_color_token="color.primary",
        body_color_token="color.text",
        accent_token="color.accent",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        requires_cards=True,
    ),
    "comparison_table": ArchetypeSlotBlueprint(
        archetype_id="comparison_table",
        default_theme="accent",
        surface_token="color.primary",
        heading_color_token="color.background",
        body_color_token="color.text",
        accent_token="color.accent",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        requires_comparison_rows=True,
    ),
    "quote_spotlight": ArchetypeSlotBlueprint(
        archetype_id="quote_spotlight",
        default_theme="light",
        surface_token="color.surface",
        heading_color_token="color.text",
        body_color_token="color.text",
        accent_token="color.primary",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        max_bullets=2,
    ),
    "closing_cta": ArchetypeSlotBlueprint(
        archetype_id="closing_cta",
        default_theme="dark",
        surface_token="color.primary",
        heading_color_token="color.background",
        body_color_token="color.background",
        accent_token="color.accent",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        max_bullets=3,
    ),
    "dark_pillars": ArchetypeSlotBlueprint(
        archetype_id="dark_pillars",
        default_theme="dark",
        surface_token="color.text",
        heading_color_token="color.background",
        body_color_token="color.background",
        accent_token="color.primary",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        requires_cards=True,
    ),
    "social_proof_metrics": ArchetypeSlotBlueprint(
        archetype_id="social_proof_metrics",
        default_theme="light",
        surface_token="color.background",
        heading_color_token="color.text",
        body_color_token="color.text",
        accent_token="color.primary",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
    ),
    "kpi_feature_split": ArchetypeSlotBlueprint(
        archetype_id="kpi_feature_split",
        default_theme="light",
        surface_token="color.background",
        heading_color_token="color.text",
        body_color_token="color.text",
        accent_token="color.primary",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
    ),
    "process_timeline": ArchetypeSlotBlueprint(
        archetype_id="process_timeline",
        default_theme="light",
        surface_token="color.background",
        heading_color_token="color.text",
        body_color_token="color.text",
        accent_token="color.primary",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        requires_cards=True,
    ),
    "bento_grid": ArchetypeSlotBlueprint(
        archetype_id="bento_grid",
        default_theme="light",
        surface_token="color.background",
        heading_color_token="color.text",
        body_color_token="color.text",
        accent_token="color.primary",
        heading_font_token="font.heading",
        body_font_token="font.body",
        mono_font_token="font.mono",
        requires_cards=True,
    ),
}


def _parse_skill_md(skill_path: Path) -> SkillDefinition:
    raw = skill_path.read_text(encoding="utf-8")
    name = skill_path.parent.name
    description = ""
    body = raw

    if raw.startswith("---"):
        parts = raw.split("---", 2)
        if len(parts) >= 3:
            fm = parts[1].strip()
            body = parts[2].strip()
            for line in fm.splitlines():
                if ":" in line:
                    k, v = line.split(":", 1)
                    k = k.strip()
                    v = v.strip().strip("\"'")
                    if k == "name":
                        name = v
                    elif k == "description":
                        description = v

    headings: list[str] = []
    rules: list[str] = []
    for line in body.splitlines():
        stripped = line.strip()
        if stripped.startswith("#"):
            headings.append(stripped.lstrip("#").strip())
        elif stripped.startswith(("- **", "1. **", "2. **", "3. **", "4. **")):
            rules.append(stripped.lstrip("-0123456789. ").strip())

    return SkillDefinition(
        skill_id=skill_path.parent.name,
        name=name,
        description=description,
        path=str(skill_path),
        headings=headings,
        rules=rules[:16],
        content=raw,
    )


def list_design_skills() -> dict[str, SkillDefinition]:
    """Load all deterministic design skills from `skills/*/SKILL.md`."""
    skills: dict[str, SkillDefinition] = {}
    if not SKILLS_DIR.exists():
        return skills
    for skill_md in sorted(SKILLS_DIR.glob("*/SKILL.md")):
        parsed = _parse_skill_md(skill_md)
        skills[parsed.skill_id] = parsed
    return skills


def get_design_skill(skill_id: str) -> SkillDefinition | None:
    """Retrieve a specific `SkillDefinition` by ID."""
    return list_design_skills().get(skill_id)


def get_slide_archetype_blueprint(archetype_id: str) -> ArchetypeSlotBlueprint:
    """Return the deterministic slot & token-binding blueprint for a slide archetype."""
    return SLIDE_ARCHETYPE_BLUEPRINTS.get(
        archetype_id, SLIDE_ARCHETYPE_BLUEPRINTS["three_column_grid"]
    )


def summarize_skills_for_tool_context() -> dict[str, Any]:
    """Return a structured summary of all loaded design skills and archetype blueprints."""
    skills = list_design_skills()
    return {
        "total_skills": len(skills),
        "skills": {
            k: {
                "name": v.name,
                "description": v.description,
                "path": v.path,
                "headings": v.headings,
                "rules_count": len(v.rules),
            }
            for k, v in skills.items()
        },
        "slide_archetype_blueprints": {
            k: v.model_dump(mode="json") for k, v in SLIDE_ARCHETYPE_BLUEPRINTS.items()
        },
    }
