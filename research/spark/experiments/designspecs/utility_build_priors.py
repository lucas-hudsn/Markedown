"""Assemble priors.draft.json from the utility_h*.py result files. Aggregates only: no token values, names or text
of any single dataset file. The synonym map is hand-curated; each entry is backed by the value profiles of utility_h4_vocab.py.

Usage: python -I utility_build_priors.py <results_dir> <out priors.draft.json>
"""
import json, os, sys
from pathlib import Path

d, out_path = sys.argv[1:3]


def _safe_child(base_dir: str, filename: str) -> Path:
    base = Path(base_dir).resolve()
    target = (base / os.path.basename(filename)).resolve()
    if not target.is_relative_to(base):
        raise ValueError(f"Path escapes base directory: {filename!r}")
    return target


def _safe_out(raw_path: str) -> Path:
    p = Path(raw_path)
    if ".." in p.parts:
        raise ValueError(f"Parent traversal not allowed: {raw_path!r}")
    return p.resolve()


L = lambda n: json.loads(_safe_child(d, f"{n}.json").read_text(encoding="utf-8"))
h1, h2, h3, h4, h5, h6, h7 = (L(f"h{i}") for i in range(1, 8))
A = "authored_no_defaults"
roles = h1[A]["describe"]["roles"]
rel = h1[A]["describe"]["relations"]


def q3(v):  # p10, p50, p90 from a p10/25/50/75/90 list
    return [round(v[0], 3), round(v[2], 3), round(v[4], 3)]


priors = {
    "_meta": {
        "what": "Aggregate statistics from DesignSpecs (arXiv 2611.17713): 17,240 unique public DESIGN.md files. DRAFT for discussion, not wired into anything.",
        "licence_flag": "DesignSpecs is academic-use only. This file holds aggregates, no file contents. Whether aggregates derived from it may ship in a commercial product is an open question for the team.",
        "built": "2026-11-28", "scripts": "utility_*.py in this folder",
        "strata": {"authored": "files without the Material-3 generator role set (>= 20 of 47 M3 roles)", "authored_no_defaults": "authored, primary is not a framework default and not a primary copied into >= 10 repositories",
                   "m3": "Material-3 generator output (Stitch); tones are algorithmic, so it says little about how people assign roles"},
        "use": "candidate values and plausibility checks only: lowest authority, never pre-selected, never confirmed without a human",
    },
    "role_ranges_oklch": {
        "_basis": f"{A}, one record per distinct core palette, n per role below; lists are p10/p50/p90",
        **{r: {"n": v["n"], "L": q3(v["L_p10_25_50_75_90"]), "C": q3(v["C_p10_25_50_75_90"]), "neutral_share": v["neutral_share"]} for r, v in roles.items()},
    },
    "role_prior_table": {
        "_basis": "position = lightness between the file's darkest (0) and lightest (1) colour, flipped for dark themes; rel_chroma = chroma / max chroma in the file. Gaussian score per role + one-to-one assignment.",
        "_accuracy": {"per_colour": h1[A]["closed_set"]["prior_table"]["colour_acc"], "gradient_boosting": h1[A]["closed_set"]["learned"]["colour_acc"],
                      "hand_rules": h1[A]["closed_set"]["smart"]["colour_acc"], "n_files": h1[A]["closed_set"]["files"], "cv": "5-fold, grouped by repository and (primary, background)"},
        **h1["prior_table_authored_no_defaults"],
    },
    "role_rules": {
        "primary_among_brand_colours": {"rule": "if usage evidence does not decide, prefer the colour with the higher contrast against the background (the darker one on light themes); do NOT use 'most chromatic'",
                                        "accuracy": h1[A]["pick_primary_among_chromatic"]},
        "primary_among_all_colours_by_value_only": h1[A]["find_primary_among_all_file_colours"],
        "hue_relations": {k: v for k, v in rel.items() if "_vs_" in k},
        "primary_on_background_contrast": rel["primary_on_background_contrast"],
        "primary_is_neutral_share": rel["primary_is_neutral"], "dark_background_share": rel["dark_background"],
        "has_secondary_or_accent": h7["analyze_ts_assumptions"]["role names by rank: primary, accent, secondary"],
    },
    "derive": {
        "_basis": "authored files, each distinct value pair once; pct = share of pairs",
        "on_colour": {"rule": "white if white reaches 4.5:1 on the base colour, else near-black (#000-#1A1A1A); never copy a pair without checking contrast",
                      "on_primary": h3["on_primary_from_primary"]["authored"], "on_secondary": h3["on_secondary_from_secondary"].get("authored"), "on_error": h3["on_error_from_error"].get("authored")},
        "hover": {"rule": "light theme: L - 0.06, chroma x 0.9, same hue; dark theme: L + 0.04..0.06", "light_bg": h3["primary_hover_authored_light_bg"], "dark_bg": h3["primary_hover_authored_dark_bg"]},
        "pressed": {"rule": "L - 0.08, chroma x 0.87, same hue", **h3["primary_pressed_from_primary"]["authored"]},
        "soft_tint": {"rule": "L + 0.31, chroma x 0.26 (tint panel behind the primary)", **h3["primary_soft_from_primary"]["authored"]},
        "disabled": {"rule": "L + 0.25, chroma x 0.48", **h3["primary_disabled_from_primary"]["authored"]},
        "secondary_text": {"rule": "L = L_text + 0.38 * (L_background - L_text); then raise contrast to >= 4.5:1 (only 72 % of real files reach it)", "position": h3["text_muted_position"]["authored"], "check": h3["rule_checks_authored"]["secondary_text"]},
        "border": {"rule": "L = L_text + 0.88 * (L_background - L_text); about 1.3:1 against the background", "position": h3["border_position"]["authored"], "check": h3["rule_checks_authored"]["border"]},
        "surface": {"rule": "same as background, or |dL| about 0.03 from it", "position": h3["surface_position"]["authored"]},
        "neutral_tint": {"rule": "no rule: about half of backgrounds are pure grey; a tinted neutral shares the primary's hue in about half of the cases",
                         "background": h3["neutral_background"]["authored"], "text": h3["neutral_text"]["authored"], "border": h3["neutral_border"]["authored"]},
        "middle_heading": {"rule": "h2 = 0.75 * h1", **h3["middle_heading"]},
        "line_height_by_size_px": h3["type_scale"]["line_height_by_size_px"],
        "tracking_on_sizes_ge_32px": {"negative_pct": h3["type_scale"]["negative_tracking_on_sizes_ge_32px_pct"], "em_p25_50_75": h3["type_scale"]["tracking_em_ge_32px_p25_50_75"]},
    },
    "defaults_when_nothing_is_measured": {
        "_finding": "conditioning on primary colour, theme, font class and 18 sector keywords beats the global mode by only 3-6 accuracy points: these are plain defaults, not brand-specific predictions",
        "_basis": "authored files, one per repository group",
        "radius_px": h2["authored"]["radius_px"], "radius_bin": h2["authored"]["radius_bin"], "spacing_base": h2["authored"]["spacing_base"], "body_px": h2["authored"]["body_px"],
        "body_line_height": h2["authored"]["body_line_height"], "h1_body_ratio": h2["authored"]["h1_body_ratio"], "adjacent_scale_ratio": h2["authored"]["adjacent_scale_ratio_median"],
        "spacing_scale": {"names": "xs/sm/md/lg/xl", "top_value_sets_pct": h3["spacing_scale"]["authored"]["top_core_value_sets"], "values_multiple_of_4_pct": h3["spacing_scale"]["authored"]["values_multiple_of_4_pct"],
                          "files_all_multiple_of_4_pct": h3["spacing_scale"]["authored"]["files_all_values_multiple_of_4_pct"], "n": h3["spacing_scale"]["authored"]["n_repo_groups"]},
        "radius_scale": {"top_names_pct_mode_p25_50_75": h3["rounded_scale"]["authored"]["top_names"][:8], "n": h3["rounded_scale"]["authored"]["n_repo_groups"],
                         "m3_generator_presets_pct": h3["rounded_scale"]["m3"]["top_core_value_sets"][:3]},
        "mono_font": h7["mono_font"],
    },
    "vocabulary": {
        "_basis": "share of repository groups; authored n = %d, m3 n = %d" % (h4["_setup"]["repo_groups"]["authored"], h4["_setup"]["repo_groups"]["m3"]),
        "canonical_colour_roles": ["primary", "on-primary", "secondary", "accent", "background", "surface", "text", "text-muted", "border", "error"],
        "to_design_md_key": {"accent": "tertiary", "text": "on-surface", "text-muted": "on-surface-variant", "border": "outline-variant", "border-strong": "outline"},
        "synonyms": {
            "primary": ["brand", "brand-primary"], "on-primary": ["primary-foreground", "on-accent", "on-dark"],
            "accent": ["tertiary", "highlight"], "background": ["canvas", "paper", "bg", "page", "ground"],
            "surface": ["card", "panel", "surface-card", "surface-raised", "surface-elevated", "surface-1"],
            "text": ["ink", "on-surface", "on-background", "foreground", "text-primary"],
            "text-muted": ["muted", "on-surface-variant", "text-secondary", "ink-muted", "muted-foreground", "ink-soft", "ink-secondary", "body"],
            "border": ["hairline", "line", "rule", "outline-variant", "border-subtle", "hairline-soft", "divider"],
            "border-strong": ["outline", "hairline-strong", "line-strong"], "error": ["danger", "destructive"],
        },
        "ambiguous_names": {"secondary": "a neutral grey in 48 % of authored files, a second brand colour in the rest: ask, do not assume", "neutral": "light surface in authored files, a seed grey in generator files",
                            "muted": "a text colour in most files, a background tint in some (same value as 'secondary' in 5 %)", "body": "body text, slightly lighter than ink"},
        "authored_colour_names_top": h4["top_names"]["colors"]["authored"][:30],
        "authored_name_value_profiles": [{k: a[k] for k in ("name", "repo_groups_pct", "position_0text_1bg_median", "C_median", "neutral_share", "nearest_m3_role_by_value")} for a in h4["authored_colour_name_profiles"][:45]],
        "typography_names": {"authored": h4["top_names"]["typography"]["authored"][:14], "m3": h4["top_names"]["typography"]["m3"][:10]},
        "type_levels": {"authored": h3["type_scale"]["authored"]["levels"][:10], "m3": h3["type_scale"]["m3"]["levels"][:9]},
        "component_names_authored": h4["top_names"]["components"]["authored"][:20],
    },
    "rules_section": {
        "_finding": "Do's & Don'ts bullets are specific to their project (only 10 % occur in a second repository group), so they are no source of rule TEXT; the topic mix is a checklist of what a rules section usually covers",
        "boilerplate": h5["boilerplate"]["authored"], "topics": h5["rule_topics_authored"],
    },
    "export_guards": {
        "warning_free_share": h6["warnings_per_file"], "files_with_rule_pct_authored": h6["files_with_rule_pct"]["authored"][:9],
        "contrast_failures": h6["contrast_ratio"],
        "guards": ["every typography token is a map, never a bare string or list (the linter then reports one warning per character or item)",
                   "component props only: backgroundColor, textColor, typography, rounded, padding, size, height, width (no border, borderColor, states, description, type, use)",
                   "check every component textColor/backgroundColor pair at 4.5:1 before writing it; 42 % of real failures sit between 3:1 and 4.5:1 (white on a mid-tone brand colour)",
                   "never write a component whose textColor equals its backgroundColor (ghost or transparent variants): 10 % of failures are 1.0:1",
                   "no extra top-level maps (motion, radius, layout, breakpoints, colors-dark, themes): they are silently ignored"],
    },
    "pipeline_calibration": h7["analyze_ts_assumptions"],
}
_safe_out(out_path).write_text(json.dumps(priors, indent=1, ensure_ascii=False), encoding="utf-8")
print("written", out_path)
