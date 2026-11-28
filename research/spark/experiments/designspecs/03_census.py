"""Q1, Q3-Q7: provenance classes, default-ness, linkability, quality tiers, licences, doc coverage.

Usage: python -I 03_census.py <dataset_dir> <scratch_dir> [tailwind4_colors.js]
Needs features.jsonl, files_slim.jsonl, clusters.json, brand_hits.json in scratch.
Writes to scratch: census.json (aggregates), file_classes.jsonl (per file: class, tier; refs only),
samples_*.json (for eyeballing). Prints census.json.
"""
import collections
import json
import random
import re
import statistics
import sys

sys.path.insert(0, __file__.rsplit("/", 1)[0])
import dslib  # noqa: E402

DATA, SCRATCH = sys.argv[1].rstrip("/"), sys.argv[2].rstrip("/")
TW4 = sys.argv[3] if len(sys.argv) > 3 else None
DEFAULTS = dslib.default_table(TW4)
C = collections.Counter
random.seed(20261128)

F = {}
with dslib.safe_dir_file(SCRATCH, "features.jsonl").open() as fh:
    for l in fh:
        f = json.loads(l)
        F[f["sha256"]] = f
with dslib.safe_dir_file(SCRATCH, "clusters.json").open() as fh:
    CL = json.load(fh)
with dslib.safe_dir_file(SCRATCH, "brand_hits.json").open() as fh:
    BR = json.load(fh)
repos = {}
with dslib.safe_dir_file(DATA, "repositories.jsonl").open() as fh:
    for l in fh:
        r = json.loads(l)
        repos[r["repo_id"]] = r
with dslib.safe_dir_file(SCRATCH, "files_slim.jsonl").open() as fh:
    files = [json.loads(l) for l in fh]
by_sha = collections.defaultdict(list)
by_repo = collections.defaultdict(list)
for fl in files:
    by_sha[fl["sha256"]].append(fl)
    by_repo[fl["repo_id"]].append(fl)
res = {}

# ------------------------------------------------------------------ Q1 provenance classes
STITCH7 = ["brand & style", "colors", "typography", "layout & spacing", "elevation & depth", "shapes", "components"]
STITCH_PATH = re.compile(r"(^|[/_\-. ])stitch", re.I)
GENERIC_BRAND_H1 = re.compile(r"^design system (inspired by|inspiration of|inspiration from) ", re.I)
GENERIC_BRAND_NAME = re.compile(r"(design[- ]analysis| analysis)$", re.I)
CATALOG_PATH = re.compile(
    r"awesome-design|(^|/)design-mds?/|design-systems?/|brand-inspiration|(^|/)catalog/|design-references?/|"
    r"(^|/)(templates?|presets?|themes|styles|examples|references?|baselines|mirrors?|vendor(ed)?)/", re.I)

lineage_repos = collections.defaultdict(set)
for sha, fls in by_sha.items():
    for fl in fls:
        lineage_repos[CL[sha]["c50"]].add(fl["repo_id"])

# per-repo: number of DESIGN.md files and of distinct names => gallery detection
repo_names = collections.defaultdict(set)
for fl in files:
    repo_names[fl["repo_id"]].add((F[fl["sha256"]]["name"] or "").strip().lower())


def content_flags(sha):
    f = F[sha]
    fl = {}
    b = BR.get(sha)
    fl["brand"] = bool(b and b["tier"] in ("T1", "T2") and not b["own_org"]) or bool(
        f["h1"] and GENERIC_BRAND_H1.match(f["h1"])) or bool(f["name"] and GENERIC_BRAND_NAME.search(f["name"]))
    fl["inspired"] = bool(b and b["tier"] == "T3")
    fl["multi_repo"] = len({x["repo_id"] for x in by_sha[sha]}) >= 3
    fl["lineage_multi_repo"] = len(lineage_repos[CL[sha]["c50"]]) >= 3
    fl["stitch_struct"] = f["h2"][:7] == STITCH7 and f["m3_roles"] >= 28
    fl["stitch_m3_only"] = f["m3_roles"] >= 28
    fl["stitch_skeleton_only"] = f["h2"][:7] == STITCH7
    fl["spec_skeleton"] = f["h2"][:3] == ["overview", "colors", "typography"]
    return fl


FLAGS = {sha: content_flags(sha) for sha in F}


def file_class(fl):
    """Mutually exclusive provenance class for one file (first match wins)."""
    sha, path, rid = fl["sha256"], fl["path"], fl["repo_id"]
    g = FLAGS[sha]
    n_repo_files = len(by_repo[rid])
    if g["brand"]:
        return "A_third_party_brand_catalogue"
    if g["multi_repo"] or g["lineage_multi_repo"]:
        return "B_template_copied_across_repos"
    stitch = g["stitch_struct"] or g["stitch_m3_only"] or bool(STITCH_PATH.search(path))
    gallery = n_repo_files >= 6 and len(repo_names[rid]) >= 6 and (
        CATALOG_PATH.search(path) or n_repo_files >= 20) and not stitch
    if gallery:
        return "C_gallery_or_template_collection"
    if stitch:
        return "D_stitch_export_own_project"
    if g["spec_skeleton"]:
        return "E_spec_template_own_project"
    return "F_custom_structure_own_project"


for fl in files:
    fl["cls"] = file_class(fl)
# catalogue-repo rule: in a repo with >= 20 files of which >= 50 % are brand files, the rest are
# catalogue entries for brands our list does not know
for rid, fls in by_repo.items():
    if len(fls) >= 20 and sum(x["cls"].startswith("A_") for x in fls) >= 0.5 * len(fls):
        for x in fls:
            if x["cls"][0] in "CEF":
                x["cls"] = "A_third_party_brand_catalogue"
cls_files = C(fl["cls"] for fl in files)
cls_sha = collections.defaultdict(set)
cls_repo = collections.defaultdict(set)
cls_lin = collections.defaultdict(set)
for fl in files:
    cls_sha[fl["cls"]].add(fl["sha256"])
    cls_repo[fl["cls"]].add(fl["repo_id"])
    cls_lin[fl["cls"]].add(CL[fl["sha256"]]["c50"])
res["q1_classes"] = {k: {"files": cls_files[k], "file_share": round(cls_files[k] / len(files), 3),
                         "unique_contents": len(cls_sha[k]), "lineages_j50": len(cls_lin[k]),
                         "repos": len(cls_repo[k])} for k in sorted(cls_files)}
res["q1_fingerprints_unique_contents"] = {
    "n": len(F),
    "stitch_exact_7_heading_skeleton": sum(g["stitch_skeleton_only"] for g in FLAGS.values()),
    "material3_role_palette_ge28_roles": sum(g["stitch_m3_only"] for g in FLAGS.values()),
    "both (stitch_struct)": sum(g["stitch_struct"] for g in FLAGS.values()),
    "identical_47_colour_key_set": C(f["color_keys_hash"] for f in F.values()).most_common(1)[0][1],
    "spec_skeleton_overview_colors_typography": sum(g["spec_skeleton"] for g in FLAGS.values()),
    "text_mentions_stitch": sum(1 for f in F.values() if "stitch" in f["fp"]),
    "text_says_generated_or_extracted": sum(1 for f in F.values() if "generated_by" in f["fp"]),
    "text_mentions_awesome_design_md": sum(1 for f in F.values() if "awesome_design_md" in f["fp"]),
    "has_agent_prompt_guide_heading": sum(1 for f in F.values() if "agent_prompt_guide" in f["fp"]),
}
res["q1_fingerprints_files"] = {
    "n": len(files),
    "path_contains_stitch": sum(1 for fl in files if STITCH_PATH.search(fl["path"])),
    "stitch_struct_or_path": sum(1 for fl in files if FLAGS[fl["sha256"]]["stitch_struct"] or STITCH_PATH.search(fl["path"])),
    "stitch_struct": sum(1 for fl in files if FLAGS[fl["sha256"]]["stitch_struct"]),
    "root_level_path": sum(1 for fl in files if "/" not in fl["path"]),
    "content_in_ge3_repos": sum(1 for fl in files if FLAGS[fl["sha256"]]["multi_repo"]),
    "in_repo_with_ge6_files": sum(1 for fl in files if len(by_repo[fl["repo_id"]]) >= 6),
    "in_repo_with_ge20_files": sum(1 for fl in files if len(by_repo[fl["repo_id"]]) >= 20),
}
OWN = ("D_stitch_export_own_project", "E_spec_template_own_project", "F_custom_structure_own_project")
own_repos = {fl["repo_id"] for fl in files if fl["cls"] in OWN}
non_stitch_own_repos = {fl["repo_id"] for fl in files if fl["cls"] in OWN[1:]}
stitch_only_repos = own_repos - non_stitch_own_repos
own_lineages = {CL[fl["sha256"]]["c50"] for fl in files if fl["cls"] in OWN}
res["q1_independence_funnel"] = {
    "files": len(files), "unique_sha256": len(F),
    "lineages_j80": len({v["c80"] for v in CL.values()}),
    "lineages_j50_plus_name_palette": len({v["c50"] for v in CL.values()}),
    "own_project_lineages (classes D+E+F)": len(own_lineages),
    "own_project_repos (>=1 file in D/E/F)": len(own_repos),
    "of which only Stitch exports": len(stitch_only_repos),
    "of which >=1 non-Stitch file (E/F)": len(non_stitch_own_repos),
    "third_party_brand_lineages": len(cls_lin["A_third_party_brand_catalogue"]),
    "repos_with_only_catalogue_or_template_files": len(repos) - len(own_repos),
}

# generator / template signatures per unique content (first match wins)
CNS = {sha for sha, f in F.items() if "creative_north_star" in f["fp"]}
sha_letter = {}
for fl in files:
    sha_letter[fl["sha256"]] = min(sha_letter.get(fl["sha256"], "Z"), fl["cls"][0])
sig = C()
for sha, letter in sha_letter.items():
    if letter == "A":
        sig["1_third_party_brand_catalogue"] += 1
    elif letter == "B":
        sig["2_template_copied_across_ge3_repos"] += 1
    elif letter == "C":
        sig["3_gallery_or_template_collection"] += 1
    elif letter == "D":
        sig["4_stitch_or_material3_export"] += 1
    elif sha in CNS:
        sig["5_skill_template_creative_north_star"] += 1
    elif letter == "E":
        sig["6_spec_section_order_no_known_template"] += 1
    else:
        sig["7_custom_structure_no_known_template"] += 1
res["q1_generator_signature_unique_contents"] = {k: [v, round(v / len(F), 3)] for k, v in sorted(sig.items())}
sigf = C()
for fl in files:
    letter = fl["cls"][0]
    sigf["known_generator_or_redistributed" if letter in "ABCD" or fl["sha256"] in CNS else "no_known_template"] += 1
res["q1_generator_signature_files"] = {k: [v, round(v / len(files), 3)] for k, v in sigf.items()}
res["q1_repo_level"] = {
    "repos_with_non_stitch_own_file_without_skill_template": len(
        {fl["repo_id"] for fl in files if fl["cls"][0] in "EF" and fl["sha256"] not in CNS}),
}

# creation-date bursts
months = C((repos[rid]["created_at"] or "")[:7] for rid in repos)
res["q1_repo_created_by_month_2026"] = {m: n for m, n in sorted(months.items()) if m >= "2026-01"}
res["q1_repo_created_before_2026"] = sum(n for m, n in months.items() if m < "2026-01")
res["q1_repo_pushed_by_month"] = dict(sorted(C((repos[rid]["pushed_at"] or "")[:7] for rid in repos).items())[-8:])

# ------------------------------------------------------------------ Q3 default-ness
CHROM_DEFAULTS = [(dslib.to_rgb(h), lab) for h, lab in DEFAULTS.items()
                  if dslib.chroma(dslib.to_rgb(h)) >= 15]
_near_cache = {}


def near_default(hexv):
    if hexv not in _near_cache:
        rgb = dslib.to_rgb(hexv)
        best = min(((dslib.delta_e00(rgb, d), lab) for d, lab in CHROM_DEFAULTS), key=lambda x: x[0])
        _near_cache[hexv] = best
    return _near_cache[hexv]


NEAR_DE = 1.0  # CIEDE2000. At dE<=2 a random colour already matches 12 % of the time (see null baseline).
_null = [tuple(random.randrange(256) for _ in range(3)) for _ in range(6000)]
_null = [c for c in _null if dslib.chroma(c) >= 8][:4000]
_nd = [min(dslib.delta_e00(c, d) for d, _ in CHROM_DEFAULTS) for c in _null]
res["q3_null_baseline_random_srgb"] = {
    "n_random_colours_chroma_ge8": len(_null), "n_chromatic_default_colours": len(CHROM_DEFAULTS),
    "share_within_dE_le1": round(sum(x <= 1 for x in _nd) / len(_nd), 3),
    "share_within_dE_le2": round(sum(x <= 2 for x in _nd) / len(_nd), 3),
    "share_within_dE_le3": round(sum(x <= 3 for x in _nd) / len(_nd), 3),
}

# stock Stitch tonal primaries: a primary hex shared by Stitch-structured files in >= 10 different repos
stitch_prim_repos = collections.defaultdict(set)
for sha, g in FLAGS.items():
    if g["stitch_m3_only"] and F[sha]["primary"]:
        for fl in by_sha[sha]:
            stitch_prim_repos[F[sha]["primary"]].add(fl["repo_id"])
STOCK_STITCH = {h for h, rs in stitch_prim_repos.items() if len(rs) >= 10}
res["q3_stock_stitch_primaries"] = {"n_hex_shared_by_ge10_repos": len(STOCK_STITCH),
                                    "top": sorted(((len(rs), h) for h, rs in stitch_prim_repos.items()), reverse=True)[:12]}
palette_repos = collections.defaultdict(set)
for sha, f in F.items():
    if f["palette_hash"] and f["n_palette_unique"] >= 8:
        for fl in by_sha[sha]:
            palette_repos[f["palette_hash"]].add(fl["repo_id"])


def primary_class(sha):
    f = F[sha]
    p = f["primary"]
    if not p:
        return "no_primary_token"
    rgb = dslib.to_rgb(p)
    if p in ("#000000", "#ffffff"):
        return "pure_black_or_white"
    if p in DEFAULTS and dslib.chroma(rgb) >= 15:
        return "exact_framework_default"
    if dslib.chroma(rgb) < 8:
        return "neutral_grey_or_near_black"
    if FLAGS[sha]["stitch_m3_only"] and p in STOCK_STITCH:
        return "stock_stitch_tonal"
    d, _ = near_default(p)
    if d <= NEAR_DE:
        return "near_framework_default"
    return "distinct_chromatic"


SYSTEM_FONTS = dslib.DEFAULT_FONTS - {"inter", "inter variable", "inter var", "geist", "geist sans", "geist mono", "roboto"}


def font_class(sha):
    fm = F[sha]["font_main"]
    if not fm:
        return "no_font_token"
    if fm.startswith("inter"):
        return "inter"
    if fm.startswith("geist"):
        return "geist"
    if fm == "roboto":
        return "roboto"
    if fm in SYSTEM_FONTS:
        return "system_stack"
    return "other_named_font"


PC = {sha: primary_class(sha) for sha in F}
FC = {sha: font_class(sha) for sha in F}


def defaultness(shas, label):
    shas = list(shas)
    n = len(shas)
    pc, fc = C(PC[s] for s in shas), C(FC[s] for s in shas)
    exact_fam = C((F[s]["primary_default"] or "").split("-")[0] for s in shas if PC[s] == "exact_framework_default")
    brand_signal = sum(1 for s in shas if PC[s] == "distinct_chromatic" and FC[s] == "other_named_font")
    colour_signal = sum(1 for s in shas if PC[s] == "distinct_chromatic")
    chrom_def = [F[s]["n_chromatic_default"] / F[s]["n_chromatic"] for s in shas if F[s]["n_chromatic"] >= 3]
    fonts = C(F[s]["font_main"] for s in shas if F[s]["font_main"])
    nf = sum(fonts.values())
    shared_pal = sum(1 for s in shas if F[s]["palette_hash"] and len(palette_repos.get(F[s]["palette_hash"], ())) >= 2)
    return {
        "n": n,
        "primary_class_share": {k: round(v / n, 3) for k, v in pc.most_common()},
        "exact_default_family": exact_fam.most_common(8),
        "font_class_share": {k: round(v / n, 3) for k, v in fc.most_common()},
        "top10_fonts_share_of_files_with_font": round(sum(v for _, v in fonts.most_common(10)) / nf, 3) if nf else None,
        "top10_fonts": [k for k, _ in fonts.most_common(10)],
        "distinct_main_fonts": len(fonts),
        "share_ge50pct_of_chromatic_colours_exact_default (files with >=3 chromatic)":
            round(sum(x >= 0.5 for x in chrom_def) / len(chrom_def), 3) if chrom_def else None,
        "n_with_ge3_chromatic": len(chrom_def),
        "whole_palette_identical_to_file_in_other_repo": round(shared_pal / n, 3),
        "colour_signal (distinct chromatic primary)": round(colour_signal / n, 3),
        "brand_signal (distinct chromatic primary AND non-default font)": round(brand_signal / n, 3),
    }


res["q1_repo_level"]["repos_with_non_stitch_own_file_with_distinct_primary_and_named_font"] = len(
    {fl["repo_id"] for fl in files if fl["cls"][0] in "EF"
     and PC[fl["sha256"]] == "distinct_chromatic" and FC[fl["sha256"]] == "other_named_font"})
res["q1_repo_level"]["same_but_also_no_skill_template"] = len(
    {fl["repo_id"] for fl in files if fl["cls"][0] in "EF" and fl["sha256"] not in CNS
     and PC[fl["sha256"]] == "distinct_chromatic" and FC[fl["sha256"]] == "other_named_font"})
res["q3_defaultness"] = {
    "all_unique_contents": defaultness(F, "all"),
    "stitch_exports_own (D)": defaultness(cls_sha["D_stitch_export_own_project"], "D"),
    "non_stitch_own (E+F)": defaultness(cls_sha["E_spec_template_own_project"] | cls_sha["F_custom_structure_own_project"], "EF"),
    "third_party_brand (A)": defaultness(cls_sha["A_third_party_brand_catalogue"], "A"),
}

# ------------------------------------------------------------------ Q4 ground-truth linkability
DEPLOY = re.compile(r"https?://[\w.\-]+\.(vercel\.app|netlify\.app|github\.io|pages\.dev|web\.app|firebaseapp\.com|"
                    r"onrender\.com|fly\.dev|railway\.app|herokuapp\.com|surge\.sh|replit\.app|lovable\.app|"
                    r"streamlit\.app|workers\.dev|azurewebsites\.net|up\.railway\.app)\b[^\s]*", re.I)
NOT_SITE = re.compile(r"github\.com|githubusercontent|googleapis|gstatic|w3\.org|npmjs|figma\.com|tailwindcss|"
                      r"shadcn|material\.io|design\.google|withgoogle|mozilla\.org|wikipedia|schema\.org|unsplash|"
                      r"localhost|127\.0\.0\.1|example\.(com|org)|shields\.io|cdn\.|jsdelivr|unpkg|fontshare|"
                      r"fonts\.|bunny\.net|youtube|youtu\.be|twitter\.com|x\.com|linkedin|medium\.com|"
                      r"webaim|a11y|apple\.com/design|developer\.|docs\.|lucide|heroicons|iconify|phosphor|"
                      r"placehold|picsum|gravatar|cloudinary|imgur|\.(png|jpe?g|svg|gif|webp|woff2?|css|js)(\?|$)|"
                      r"radix-ui|vercel\.com/(font|geist)|rsms\.me|opensource\.org|creativecommons|anthropic\.com|openai\.com", re.I)
URL_RE = re.compile(r"https?://[^\s)>\]\"'`,]+")
FE_LANGS = {"CSS", "SCSS", "Less", "Sass", "Stylus", "HTML", "TypeScript", "JavaScript", "Vue", "Svelte",
            "Astro", "MDX", "Blade", "PHP", "Dart", "Swift", "Kotlin"}
STYLE_LANGS = {"CSS", "SCSS", "Less", "Sass", "Stylus"}


def repo_link_info(rid, only_classes=None):
    r = repos[rid]
    info = {}
    info["github_pages_repo_name"] = r["full_name"].lower().endswith(".github.io")
    d = r["description"] or ""
    durls = URL_RE.findall(d)
    info["description_has_url"] = bool(durls)
    info["description_deploy_url"] = bool(DEPLOY.search(d))
    fm_site, body_deploy, body_custom, figma, cssmention = False, False, False, False, False
    for fl in by_repo[rid]:
        if only_classes and fl["cls"] not in only_classes:
            continue
        f = F[fl["sha256"]]
        for k, v in f["fm_urls"].items():
            if re.search(r"source|url|website|homepage|site|canonical", k, re.I) and not NOT_SITE.search(v):
                fm_site = True
        for u in f["urls"]:
            if DEPLOY.match(u):
                body_deploy = True
            elif not NOT_SITE.search(u):
                body_custom = True
            if "figma.com" in u:
                figma = True
        if "css_file_mention" in f["fp"]:
            cssmention = True
    info["designmd_frontmatter_site_url"] = fm_site
    info["designmd_body_deploy_host_url"] = body_deploy
    info["designmd_body_other_site_url"] = body_custom
    info["designmd_figma_url"] = figma
    info["designmd_names_css_or_tailwind_config_file"] = cssmention
    langs = set(r["languages"] or {})
    info["repo_has_stylesheet_language"] = bool(langs & STYLE_LANGS)
    info["repo_has_frontend_language"] = bool(langs & FE_LANGS)
    info["strong_site_link"] = (info["github_pages_repo_name"] or info["description_deploy_url"] or fm_site or body_deploy)
    info["any_site_link"] = info["strong_site_link"] or info["description_has_url"] or body_custom
    info["css_in_repo_and_named_in_designmd"] = info["repo_has_stylesheet_language"] and cssmention
    return info


def link_table(rids, only_classes=None):
    rids = list(rids)
    agg = C()
    for rid in rids:
        for k, v in repo_link_info(rid, only_classes).items():
            agg[k] += bool(v)
    return {"repos": len(rids), **{k: [v, round(v / len(rids), 3)] for k, v in sorted(agg.items())}}


res["q4_linkability"] = {
    "all_repos": link_table(repos),
    "own_project_repos": link_table(own_repos, set(OWN)),
    "own_project_non_stitch_repos": link_table(non_stitch_own_repos, set(OWN[1:])),
}
# URL sample for an optional liveness check (stays in scratch)
cands = []
for rid in own_repos:
    r = repos[rid]
    u = None
    if r["full_name"].lower().endswith(".github.io"):
        u = "https://" + r["full_name"].split("/")[1].lower() + "/"
    m = DEPLOY.search(r["description"] or "")
    if m:
        u = m.group(0).rstrip(".,;")
    for fl in by_repo[rid]:
        for x in F[fl["sha256"]]["urls"]:
            if DEPLOY.match(x):
                u = u or x
    if u:
        cands.append({"repo": r["full_name"], "url": u})
random.shuffle(cands)
with dslib.safe_dir_file(SCRATCH, "samples_urls.json").open("w") as fh:
    json.dump(cands[:60], fh, indent=0)
res["q4_strong_url_candidates_own_repos"] = len(cands)

# ------------------------------------------------------------------ Q5 quality tiers
def best_warn(sha):
    """Fewest-warning instance of a content (the linter result is content-determined, so all agree)."""
    return min(sum(fl["warn"].values()) for fl in by_sha[sha])


def criteria(sha):
    f = F[sha]
    g = FLAGS[sha]
    stars = max((repos[fl["repo_id"]]["stars"] or 0) for fl in by_sha[sha])
    warn_rules = set()
    for fl in by_sha[sha]:
        warn_rules |= set(fl["warn"])
    c = {
        "lint_clean": best_warn(sha) == 0,
        "lint_no_structural_warning": not (warn_rules - {"orphaned-tokens", "contrast-ratio"}),
        "prose_rationale": f["prose_words"] >= 400 and f["why_words"] >= 5,
        "dos_and_donts": f["dodont_entries"] >= 4,
        "non_default_palette": PC[sha] == "distinct_chromatic" and f["n_chromatic"] >= 2,
        "components_ge3": f["n_components"] >= 3,
        "typography_ge3_levels": f["typo_levels"] >= 3 and f["n_font_sizes"] >= 3,
        "stars_ge3": stars >= 3,
        "original": (not g["brand"] and not g["multi_repo"] and not g["lineage_multi_repo"]
                     and any(fl["cls"] in OWN for fl in by_sha[sha])),
        "not_stitch_export": not g["stitch_struct"] and not g["stitch_m3_only"] and not any(STITCH_PATH.search(fl["path"]) for fl in by_sha[sha]),
    }
    return c, stars


CRIT = {sha: criteria(sha) for sha in F}
res["q5_criteria_pass_rate_unique_contents"] = {
    k: round(sum(c[k] for c, _ in CRIT.values()) / len(F), 3) for k in next(iter(CRIT.values()))[0]}
_orig = [c for c, _ in CRIT.values() if c["original"]]
res["q5_criteria_pass_rate_original_only"] = {
    "n": len(_orig), **{k: round(sum(c[k] for c in _orig) / len(_orig), 3) for k in _orig[0]}}
res["q5_lint_clean_and_components_ge3_original"] = sum(c["lint_clean"] and c["components_ge3"] for c in _orig)


CONTENT = ["lint_clean", "prose_rationale", "dos_and_donts", "non_default_palette", "components_ge3",
           "typography_ge3_levels"]


def tier(sha):
    """Stars are NOT a gate (86 % of files sit in repos with < 3 stars); they are reported alongside."""
    c, _ = CRIT[sha]
    if not c["original"]:
        return "excluded_clone_template_duplicate"
    score = sum(c[k] for k in CONTENT)
    if score == 6:
        return "gold"
    # lint may carry orphaned-token / contrast warnings only (they fire as soon as components exist)
    if score == 5 and not c["lint_clean"] and c["lint_no_structural_warning"]:
        return "gold_relaxed_lint"
    if score >= 4:
        return "silver"
    if score >= 2:
        return "bronze"
    return "thin"


TIER = {sha: tier(sha) for sha in F}
tc = C(TIER.values())
res["q5_tiers_unique_contents"] = dict(tc.most_common())
res["q5_tiers_files"] = dict(C(TIER[fl["sha256"]] for fl in files).most_common())
res["q5_score_hist_original_only (0-6 content criteria)"] = dict(sorted(C(
    sum(CRIT[s][0][k] for k in CONTENT) for s in F if CRIT[s][0]["original"]).items()))
for t in ("gold", "gold_relaxed_lint", "silver"):
    shas = [s for s in F if TIER[s] == t]
    res[f"q5_{t}_detail"] = {
        "unique_contents": len(shas),
        "repos": len({fl["repo_id"] for s in shas for fl in by_sha[s]}),
        "stitch_or_m3_share": round(sum(not CRIT[s][0]["not_stitch_export"] for s in shas) / max(1, len(shas)), 3),
        "stars_ge3": sum(CRIT[s][0]["stars_ge3"] for s in shas),
        "stars_ge50": sum(CRIT[s][1] >= 50 for s in shas),
        "median_bytes": statistics.median(F[s]["bytes"] for s in shas) if shas else None,
        "names_css_or_tailwind_file": sum("css_file_mention" in F[s]["fp"] for s in shas),
        "root_level_path": sum(any("/" not in fl["path"] for fl in by_sha[s]) for s in shas),
        "skill_template_creative_north_star": sum(s in CNS for s in shas),
        "repo_has_stylesheet_language": sum(
            any(set(repos[fl["repo_id"]]["languages"] or {}) & STYLE_LANGS for fl in by_sha[s]) for s in shas),
    }


def ref(sha):
    fl = sorted(by_sha[sha], key=lambda x: x["path"])[0]
    r = repos[fl["repo_id"]]
    return {"full_name": r["full_name"], "path": fl["path"], "commit": fl["commit_sha"], "stars": r["stars"],
            "license": r["license_spdx_id"], "sha256": sha}


gold = sorted((s for s in F if TIER[s] == "gold"), key=lambda s: -CRIT[s][1])
gold_rel = sorted((s for s in F if TIER[s] == "gold_relaxed_lint"), key=lambda s: -CRIT[s][1])
with dslib.safe_dir_file(SCRATCH, "gold_refs.json").open("w") as fh:
    json.dump({"gold": [ref(s) for s in gold], "gold_relaxed_lint": [ref(s) for s in gold_rel]}, fh, indent=0)

# ------------------------------------------------------------------ Q6 licences
PERMISSIVE = {"MIT", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause", "ISC", "Unlicense", "CC0-1.0", "0BSD",
              "MIT-0", "CC-BY-4.0", "WTFPL"}
COPYLEFT = {"AGPL-3.0", "GPL-3.0", "GPL-2.0", "LGPL-3.0", "MPL-2.0", "EUPL-1.2", "OSL-3.0"}


def lic_table(shas):
    c = C()
    for s in shas:
        fl = sorted(by_sha[s], key=lambda x: x["path"])[0]
        lic = repos[fl["repo_id"]]["license_spdx_id"]
        c["none (all rights reserved by default)" if lic is None else
          "permissive" if lic in PERMISSIVE else "copyleft" if lic in COPYLEFT else "other/NOASSERTION"] += 1
        c["spdx:" + str(lic)] += 1
    return dict(c.most_common())


res["q6_licences"] = {
    "gold": lic_table(gold), "gold_relaxed_lint": lic_table(gold_rel),
    "silver": lic_table([s for s in F if TIER[s] == "silver"]),
    "all_unique_contents": {k: v for k, v in lic_table(F).items() if not k.startswith("spdx:")},
}

# ------------------------------------------------------------------ Q7 documents / print / slides
DOC = collections.OrderedDict([
    ("slides", r"\bslide ?decks?\b|\bpitch ?decks?\b|\bpresentations?\b|\bpowerpoint\b|\bpptx\b|\bslides?\b|\bkeynote\b"),
    ("report_pdf_print", r"\bpdf\b|\bprint(able|ed)?\b|\b(annual |pdf |printed )?reports?\b|\bwhite ?papers?\b|\bebooks?\b|\bone[- ]pagers?\b|\ba4\b|\bus letter\b"),
    ("invoice_quote", r"\binvoices?\b|\bquotations?\b|\bangebot\b|\brechnung\b|\breceipts?\b|\bpurchase orders?\b"),
    ("resume_cv", r"\bresumes?\b|\brésumés?\b|\bcurriculum vitae\b|\bcv\b"),
    ("email_newsletter", r"\bemail templates?\b|\bnewsletters?\b|\bhtml emails?\b|\btransactional emails?\b"),
    ("print_collateral", r"\bletterheads?\b|\bbusiness cards?\b|\bbrochures?\b|\bflyers?\b|\bposters?\b|\bcertificates?\b|\bsignage\b"),
])
DOCRX = {k: re.compile(v, re.I) for k, v in DOC.items()}
NOISE = re.compile(r"presentation layer|data presentation|presentational|blueprint|report(ing)? (dashboard|page|view|screen)|"
                   r"reports? (app|tool|platform)|print\(", re.I)
DOC_KEYS = {"canvas", "page", "print", "slide", "slides", "paper", "pagesize", "page_size", "document"}
doc_hits = collections.defaultdict(set)
doc_fmkey = set()
for sha, f in F.items():
    subj = NOISE.sub(" ", " | ".join(x for x in (f["name"], f["description"], f["h1"]) if x))
    for k, rx in DOCRX.items():
        if rx.search(subj):
            doc_hits[k].add(sha)
    if {k.lower() for k in f["fm_keys"]} & DOC_KEYS:
        doc_fmkey.add(sha)
any_doc = set().union(*doc_hits.values()) | doc_fmkey
res["q7_doc_print_slides"] = {
    "method": "regex on name/description/H1 only (strict subject match) or page/canvas/print key in front matter",
    "unique_contents_any": len(any_doc),
    "lineages_any": len({CL[s]["c50"] for s in any_doc}),
    "by_type_unique_contents": {k: len(v) for k, v in doc_hits.items()},
    "page_or_canvas_key_in_front_matter": len(doc_fmkey),
    "original_only (not clone/template)": sum(1 for s in any_doc if CRIT[s][0]["original"]),
    "tiers": dict(C(TIER[s] for s in any_doc).most_common()),
    "permissive_licence_and_original": sum(
        1 for s in any_doc if CRIT[s][0]["original"]
        and repos[sorted(by_sha[s], key=lambda x: x["path"])[0]["repo_id"]]["license_spdx_id"] in PERMISSIVE),
    "prior_p1_number": "150 document specs in 92 families (research/designspecs/doc-types.md, LLM-labelled)",
}
with dslib.safe_dir_file(SCRATCH, "doc_shas.json").open("w") as fh:
    json.dump(sorted(any_doc), fh)

# ------------------------------------------------------------------ dumps for eyeballing
with dslib.safe_dir_file(SCRATCH, "file_classes.jsonl").open("w") as out:
    for fl in files:
        out.write(json.dumps({"repo_id": fl["repo_id"], "path": fl["path"], "sha256": fl["sha256"],
                              "cls": fl["cls"], "tier": TIER[fl["sha256"]]}) + "\n")
with dslib.safe_dir_file(SCRATCH, "census.json").open("w") as fh:
    json.dump(res, fh, indent=1)
print(json.dumps(res, indent=1))
